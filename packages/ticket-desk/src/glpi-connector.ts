import {
  zonedTimeToUtc,
  type Category,
  type Employee,
  type Impact,
  type Priority,
  type SupportGroup,
  type Ticket,
  type TicketEvent,
  type TicketStatus,
} from '@sda/domain';
import { z } from 'zod';
import type { ConnectorCall, NewTicket, PeopleDirectory, TicketConnector } from './connector';
import { ServiceDeskError } from './errors';
import { decodeStored, htmlToText, textToHtml } from './glpi-text';
import { createJsonHttp, type JsonHttpOptions, type JsonRequest } from './http';

/** Profiles that come with GLPI and work on everybody's tickets. */
export const GLPI_ANALYST_PROFILES: readonly string[] = ['Super-Admin', 'Admin', 'Supervisor', 'Technician'];

export interface GlpiOptions extends Omit<JsonHttpOptions, 'headers' | 'readError'> {
  /** Address people open in the browser, such as https://glpi.example.com. */
  readonly baseUrl: string;
  /** "API token" of the GLPI account the assistant uses. */
  readonly userToken: string;
  /** Only if the API client in GLPI has one. */
  readonly appToken?: string | undefined;
  /** Time zone of the company, used for the dates when the GLPI clock matches it. */
  readonly timeZone: string;
  /** Names of the profiles that can use the console. */
  readonly analystProfiles?: readonly string[];
  /** Id of the GLPI category for each category of the assistant. */
  readonly categories?: Partial<Record<Category, number>>;
  /** Ids of the GLPI groups for the first and second level. */
  readonly groups?: Readonly<Record<SupportGroup, number>> | undefined;
  readonly clock?: () => Date;
}

export interface GlpiSystem {
  readonly connector: TicketConnector;
  readonly people: PeopleDirectory;
}

// ─── Vocabulary ──────────────────────────────────────────────────────────────

/** New, processing (assigned), processing (planned), pending, solved and closed. */
const STATUS: Record<number, TicketStatus> = {
  1: 'awaiting_analyst',
  2: 'in_progress',
  3: 'in_progress',
  4: 'awaiting_user',
  5: 'resolved',
  6: 'closed',
};
/** From 1 (very low) to 5 (very high); 6 is "major". Urgency uses the same scale. */
const PRIORITY_LEVEL: Record<Priority, number> = { critical: 5, high: 4, medium: 3, low: 2 };
const priorityOf = (level: number): Priority =>
  level >= 5 ? 'critical' : level === 4 ? 'high' : level === 3 ? 'medium' : 'low';
/** 3 is what GLPI fills in when nobody chooses. */
const IMPACT_LEVEL: Record<Impact, number> = { individual: 2, unknown: 3, team: 4, company: 5 };
const impactOf = (level: number): Impact =>
  level >= 5 ? 'company' : level === 4 ? 'team' : level === 3 ? 'unknown' : 'individual';

const TICKET_TYPE = { INC: 1, REQ: 2 } as const;
const ASSIGNED = 2;

/** Numbers of the search options, the same in every GLPI. */
const TICKET = {
  title: 1,
  id: 2,
  priority: 3,
  requester: 4,
  technician: 5,
  category: 7,
  group: 8,
  impact: 11,
  status: 12,
  type: 14,
  openedAt: 15,
  solvedAt: 17,
  updatedAt: 19,
  content: 21,
} as const;
const USER = { id: 2, email: 5 } as const;

/** Rights on tickets that the account needs, as GLPI stores them. */
const RIGHTS = [
  { bit: 1024, name: 'See all tickets' },
  // Without it, GLPI ignores the priority and calculates another one, with no error.
  { bit: 65536, name: 'Change the priority' },
];

// ─── Answers ─────────────────────────────────────────────────────────────────

/** One value, several or none. */
const Values = z
  .union([z.string(), z.number(), z.null(), z.array(z.union([z.string(), z.number(), z.null()]))])
  .optional()
  .transform((v) => [v].flat().flatMap((x) => (x === null || x === undefined || x === '' ? [] : [String(x)])));
type Row = Record<string, string[]>;
/** GLPI leaves `data` out when nothing was found. */
const SearchAnswer = z.object({ data: z.array(z.record(z.string(), Values)).default([]) });

const SessionAnswer = z.object({
  session_token: z.string().min(1),
  session: z.object({
    glpiID: z.coerce.number(),
    glpi_currenttime: z.string(),
    glpiactiveprofile: z.object({ name: z.string(), ticket: z.coerce.number().default(0) }),
  }),
});
const Created = z.object({ id: z.number().int().positive() });
const Named = z.object({ completename: z.string() });
const GroupLinks = z.array(z.object({ id: z.number(), groups_id: z.number(), type: z.number() }));
const Flag = z.coerce.number().default(0);

const UserAnswer = z.object({
  id: z.number(),
  name: z.string(),
  realname: z.string().nullish(),
  firstname: z.string().nullish(),
  is_active: Flag,
  is_deleted: Flag,
  begin_date: z.string().nullish(),
  end_date: z.string().nullish(),
});
const Emails = z.array(z.object({ email: z.string().nullable(), is_default: Flag }));
const Profiles = z.array(z.object({ profiles_id: z.union([z.string(), z.number()]).transform(String) }));

const TimelineItem = z.object({
  id: z.number(),
  date: z.string().nullish(),
  date_creation: z.string().nullish(),
  users_id: z.number(),
  content: z.string().nullable(),
  is_private: Flag,
});

/** A change of status in the history of the ticket. */
const StatusChange = z.object({
  date_mod: z.string(),
  /** "Name (id)" */
  user_name: z.string().nullish(),
  old_value: z.string().nullish(),
});

/** ["ERROR_CODE", "message"] */
const readError = (body: unknown) =>
  Array.isArray(body) && typeof body[0] === 'string'
    ? { code: body[0], message: `GLPI: ${typeof body[1] === 'string' && body[1] ? body[1] : body[0]}` }
    : undefined;

const isKind = (err: unknown, ...kinds: string[]): err is ServiceDeskError =>
  err instanceof ServiceDeskError && kinds.includes(err.kind);
/** GLPI checks the session before anything else, so nothing was done. */
const sessionEnded = (err: unknown): boolean =>
  err instanceof ServiceDeskError &&
  (err.code === 'ERROR_SESSION_TOKEN_INVALID' || err.code === 'ERROR_SESSION_TOKEN_MISSING');

/** Statuses in which the deadline is running. */
const isRunning = (status: TicketStatus) => status === 'awaiting_analyst' || status === 'in_progress';
/** GLPI dates have seconds: a ticket this recent can change again without looking different. */
const SETTLED_MS = 5_000;
const ROLE_TTL_MS = 5 * 60_000;
/** Tickets whose deadline is looked up at the same time. */
const PARALLEL = 8;

const isId = (id: string): boolean => /^[1-9]\d{0,9}$/.test(id);

// ─── Dates ───────────────────────────────────────────────────────────────────

const QUARTER_MS = 15 * 60_000;
/** "2026-12-24 09:30:00" → ms, as if it were UTC. */
const localMs = (text: string): number => Date.parse(`${text.replace(' ', 'T')}Z`);

/**
 * GLPI writes dates without a time zone, in the one of its server. Its clock, read at sign-in, shows
 * the difference; when it matches the company's time zone, that one is used, with daylight saving time.
 */
function dateReader(glpiNow: string, now: Date, timeZone: string): (text: string) => string {
  const offset = Math.round((localMs(glpiNow) - now.getTime()) / QUARTER_MS) * QUARTER_MS;
  const inCompanyZone = zonedTimeToUtc(now.getTime() + offset, timeZone).getTime() === now.getTime();
  return (text) => {
    const local = localMs(text);
    if (Number.isNaN(local)) throw new ServiceDeskError('invalid_response', `GLPI: unexpected date "${text}".`);
    return (inCompanyZone ? zonedTimeToUtc(local, timeZone) : new Date(local - offset)).toISOString();
  };
}

// ─── Connector ───────────────────────────────────────────────────────────────

interface Session {
  /** The account of the assistant. */
  readonly accountId: number;
  readonly token: string;
  readonly toIso: (text: string) => string;
}

/**
 * Connector for GLPI 10 and later, through its REST API (apirest.php). The newer "high-level" API
 * does not exist in GLPI 10, and this one is still there in GLPI 12.
 */
export function createGlpi(options: GlpiOptions): GlpiSystem {
  const {
    baseUrl,
    userToken,
    appToken,
    timeZone,
    analystProfiles = GLPI_ANALYST_PROFILES,
    categories = {},
    groups,
    clock = () => new Date(),
    ...http
  } = options;
  const send = createJsonHttp({
    // Creating a ticket also runs the rules and the notifications of GLPI.
    timeoutMs: 15_000,
    ...http,
    baseUrl: `${baseUrl.replace(/\/+$/, '').replace(/\/apirest\.php$/, '')}/apirest.php`,
    headers: appToken ? { 'app-token': appToken } : {},
    readError,
  });

  let current: Promise<Session> | undefined;
  async function signIn(): Promise<Session> {
    const { session_token, session } = await send(SessionAnswer, 'GET', '/initSession', {
      headers: { authorization: `user_token ${userToken}` },
      query: { get_full_session: 'true' },
    });
    const profile = session.glpiactiveprofile;
    const missing = RIGHTS.filter((r) => !(profile.ticket & r.bit)).map((r) => `"${r.name}"`);
    if (missing.length > 0) {
      throw new ServiceDeskError(
        'forbidden',
        `GLPI: the profile ${decodeStored(profile.name)} of the assistant's account needs the ticket right ${missing.join(' and ')}.`,
        { code: 'missing_right' },
      );
    }
    return {
      token: session_token,
      accountId: session.glpiID,
      toIso: dateReader(session.glpi_currenttime, clock(), timeZone),
    };
  }
  function session(): Promise<Session> {
    if (current) return current;
    const opening = signIn();
    current = opening;
    opening.catch(() => {
      if (current === opening) current = undefined;
    });
    return opening;
  }

  async function api<S extends z.ZodType>(
    schema: S,
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    request: JsonRequest = {},
  ): Promise<z.output<S>> {
    const used = session();
    const as = (s: Session) => send(schema, method, path, { ...request, headers: { 'session-token': s.token } });
    try {
      return await as(await used);
    } catch (err) {
      if (!sessionEnded(err)) throw err;
      if (current === used) current = undefined;
      return as(await session());
    }
  }

  const add = (path: string, input: unknown) => api(Created, 'POST', path, { body: { input } });
  const author = (call: ConnectorCall) => (isId(call.actorId) ? { users_id: Number(call.actorId) } : {});

  /** The write was accepted: whatever happens now, it must not look like it was refused. */
  async function savedThen<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (err) {
      if (isKind(err, 'unavailable')) throw err;
      throw new ServiceDeskError('unavailable', 'GLPI saved the change, but the ticket could not be read again.', {
        cause: err,
      });
    }
  }

  // Lists bring the names of categories and groups, and the settings have their ids.
  let names: Promise<{ category: Map<string, Category>; group: Map<string, SupportGroup> }> | undefined;
  function knownNames() {
    names ??= (async () => {
      const read = async <K extends string>(type: string, ids: Partial<Record<K, number>>) => {
        const entries = Object.entries(ids) as [K, number][];
        const found = await Promise.all(
          entries.map(async ([key, id]) => {
            try {
              return [(await api(Named, 'GET', `/${type}/${id}`)).completename, key] as const;
            } catch (err) {
              if (!isKind(err, 'not_found', 'forbidden')) throw err;
              throw new ServiceDeskError(
                err.kind,
                `GLPI: the assistant's account cannot read ${type} ${id} (${key}).`,
                {
                  code: 'wrong_setting',
                },
              );
            }
          }),
        );
        return new Map(found);
      };
      const [category, group] = await Promise.all([read('ITILCategory', categories), read('Group', groups ?? {})]);
      return { category, group };
    })();
    names.catch(() => (names = undefined));
    return names;
  }

  async function search(
    type: 'Ticket' | 'User',
    criteria: readonly { field: number; searchtype: string; value: string }[],
    columns: readonly number[],
    limit: number,
    more: JsonRequest = {},
  ): Promise<Row[]> {
    const query: Record<string, string | number | undefined> = { range: `0-${limit - 1}`, ...more.query };
    criteria.forEach((c, i) => {
      if (i > 0) query[`criteria[${i}][link]`] = 'AND';
      for (const [name, value] of Object.entries(c)) query[`criteria[${i}][${name}]`] = value;
    });
    columns.forEach((column, i) => (query[`forcedisplay[${i}]`] = column));
    return (await api(SearchAnswer, 'GET', `/search/${type}`, { ...more, query })).data;
  }

  const analysts = new Set(analystProfiles.map((name) => name.trim().toLowerCase()));
  /** By profile only: a reply still counts after its author leaves the company. */
  async function hasAnalystProfile(id: string): Promise<boolean> {
    const profiles = await api(Profiles, 'GET', `/User/${id}/Profile_User`, {
      query: { get_hateoas: 'false', expand_dropdowns: 'true', range: '0-999' },
    });
    return profiles.some((p) => analysts.has(decodeStored(p.profiles_id).toLowerCase()));
  }
  const authors = new Map<string, { readonly analyst: Promise<boolean>; readonly until: number }>();
  function isAnalyst(id: string): Promise<boolean> {
    const now = clock().getTime();
    const known = authors.get(id);
    if (known && known.until > now) return known.analyst;
    const analyst = hasAnalystProfile(id).catch((err: unknown) => {
      if (isKind(err, 'not_found', 'forbidden')) return false;
      authors.delete(id);
      throw err;
    });
    authors.set(id, { analyst, until: now + ROLE_TTL_MS });
    return analyst;
  }

  /** The newest first. Empty if the profile of the account cannot see this part of the ticket. */
  async function latest<S extends z.ZodType>(item: S, id: string, type: string, filter = {}): Promise<z.output<S>[]> {
    try {
      const query = { range: '0-49', sort: 'id', order: 'DESC', get_hateoas: 'false', ...filter };
      return await api(z.array(item), 'GET', `/Ticket/${id}/${type}`, { query });
    } catch (err) {
      if (isKind(err, 'forbidden')) return [];
      throw err;
    }
  }

  /**
   * When the current deadline started: the opening, the last public reply or task of an analyst, or the
   * last change of status, which includes the employee answering a pending ticket and reopening it.
   */
  async function readDeadlineStart(ticket: Ticket, requesters: readonly string[]): Promise<string> {
    const [followups, tasks, changes, { toIso, accountId }] = await Promise.all([
      latest(TimelineItem, ticket.id, 'ITILFollowup'),
      latest(TimelineItem, ticket.id, 'TicketTask'),
      latest(StatusChange, ticket.id, 'Log', { 'searchText[id_search_option]': `^${TICKET.status}$` }),
      session(),
    ]);
    const starts = [ticket.createdAt];
    for (const change of changes) {
      // "New" also ends when the assistant sends the ticket to a group, and that is not an answer.
      const byAssistant = change.user_name?.endsWith(`(${accountId})`);
      if (!(byAssistant && change.old_value === '1')) starts.push(toIso(change.date_mod));
    }
    for (const item of [...followups, ...tasks]) {
      const author = String(item.users_id);
      const written = item.date ?? item.date_creation;
      if (item.is_private || !item.users_id || !written || requesters.includes(author)) continue;
      if (await isAnalyst(author)) starts.push(toIso(written));
    }
    return starts.reduce((a, b) => (a > b ? a : b));
  }

  /** Reading it takes several requests, so it is kept until the ticket changes. */
  const deadlineStarts = new Map<string, { readonly updatedAt: string; readonly start: string }>();
  async function withDeadlineStart(ticket: Ticket, requesters: readonly string[]): Promise<Ticket> {
    // Nothing happened since the opening, or no deadline is running.
    if (ticket.updatedAt === ticket.createdAt || !isRunning(ticket.status)) return ticket;
    const known = deadlineStarts.get(ticket.id);
    if (known?.updatedAt === ticket.updatedAt) return { ...ticket, slaReferenceAt: known.start };
    const start = await readDeadlineStart(ticket, requesters);
    if (clock().getTime() - Date.parse(ticket.updatedAt) > SETTLED_MS) {
      if (deadlineStarts.size >= 1_000) deadlineStarts.clear();
      deadlineStarts.set(ticket.id, { updatedAt: ticket.updatedAt, start });
    }
    return { ...ticket, slaReferenceAt: start };
  }

  async function findTickets(
    call: ConnectorCall,
    criteria: Parameters<typeof search>[1],
    limit: number,
    requesterId: string,
  ): Promise<Ticket[]> {
    const [rows, known, { toIso }] = await Promise.all([
      search('Ticket', criteria, Object.values(TICKET), limit, {
        query: { sort: TICKET.updatedAt, order: 'DESC' },
        onRetry: call.onRetry,
      }),
      knownNames(),
      session(),
    ]);
    const found = rows.map((row) => {
      const all = (field: number) => row[field] ?? [];
      const [title, id, priority, impact, status, type, openedAt, updatedAt, solvedAt, content, category] = [
        ...[TICKET.title, TICKET.id, TICKET.priority, TICKET.impact, TICKET.status, TICKET.type],
        ...[TICKET.openedAt, TICKET.updatedAt, TICKET.solvedAt, TICKET.content, TICKET.category],
      ].map((field) => all(field)[0]);
      const state = STATUS[Number(status)];
      const opened = openedAt ?? updatedAt;
      if (!id || !state || !opened) {
        throw new ServiceDeskError('invalid_response', `GLPI: unexpected ticket ${id ?? ''} (status ${status}).`);
      }
      const requesters = all(TICKET.requester);
      const assigned = all(TICKET.group).map((name) => known.group.get(name));
      const name = title ? decodeStored(title) : `Ticket ${id}`;
      const createdAt = toIso(opened);
      const ticket: Ticket = {
        id,
        title: name,
        description: htmlToText(content ?? '') || name,
        type: Number(type) === TICKET_TYPE.REQ ? 'REQ' : 'INC',
        category: (category && known.category.get(category)) || 'other',
        priority: priorityOf(Number(priority)),
        priorityReason: null,
        impact: impactOf(Number(impact)),
        status: state,
        // A ticket can have several requesters, and it belongs to all of them. 0 is nobody.
        requesterId: requesters.includes(requesterId) ? requesterId : (requesters[0] ?? '0'),
        assignedGroup: assigned.includes('N2') ? 'N2' : assigned.includes('N1') ? 'N1' : null,
        assigneeId: all(TICKET.technician)[0] ?? null,
        source: 'portal',
        createdAt,
        updatedAt: updatedAt ? toIso(updatedAt) : createdAt,
        slaReferenceAt: createdAt,
        resolvedAt: solvedAt ? toIso(solvedAt) : null,
      };
      return { ticket, requesters };
    });
    const tickets: Ticket[] = [];
    for (let i = 0; i < found.length; i += PARALLEL) {
      const some = found.slice(i, i + PARALLEL);
      tickets.push(...(await Promise.all(some.map((f) => withDeadlineStart(f.ticket, f.requesters)))));
    }
    return tickets;
  }

  async function getTicket(call: ConnectorCall, id: string): Promise<Ticket> {
    const criteria = [{ field: TICKET.id, searchtype: 'equals', value: id }];
    const ticket = isId(id) && (await findTickets(call, criteria, 1, call.actorId)).find((t) => t.id === id);
    if (!ticket) throw new ServiceDeskError('not_found', `Ticket ${id} not found.`, { code: 'not_found' });
    return ticket;
  }

  async function getHistory(call: ConnectorCall, id: string): Promise<TicketEvent[]> {
    const items = async (type: 'ITILFollowup' | 'ITILSolution') =>
      api(z.array(TimelineItem), 'GET', `/Ticket/${id}/${type}`, {
        query: { range: '0-999', get_hateoas: 'false' },
        onRetry: call.onRetry,
      });
    const [followups, solutions, { toIso }] = await Promise.all([
      items('ITILFollowup'),
      items('ITILSolution'),
      session(),
    ]);
    const event = (kind: TicketEvent['kind']) => (item: z.output<typeof TimelineItem>) => ({
      at: toIso(item.date ?? item.date_creation ?? ''),
      kind,
      body: htmlToText(item.content ?? '') || null,
      actorId: item.users_id ? String(item.users_id) : null,
    });
    return [
      // Private notes are between analysts, and the history goes to the employee's chat.
      ...followups.filter((f) => !f.is_private).map(event('comment')),
      ...solutions.map(event('status_changed')),
    ]
      .sort((a, b) => a.at.localeCompare(b.at))
      .map((e, i) => ({ ...e, id: i + 1, ticketId: id, actorType: 'system' }));
  }

  const timelineItem = (call: ConnectorCall, id: string, text: string) => ({
    itemtype: 'Ticket',
    items_id: Number(id),
    content: text && textToHtml(text),
    ...author(call),
  });
  const followup = (call: ConnectorCall, id: string, body: string, more = {}) =>
    add('/ITILFollowup', { ...timelineItem(call, id, body), ...more });
  /** The answer of the employee takes the ticket out of "pending", as it does on the GLPI screens. */
  async function comment(call: ConnectorCall, id: string, body: string) {
    const { status, requesterId } = await getTicket(call, id);
    const answers = status === 'awaiting_user' && requesterId === call.actorId;
    return followup(call, id, body, answers ? { add_reopen: 1 } : {});
  }

  async function createTicket(call: ConnectorCall, ticket: NewTicket): Promise<Ticket> {
    if (!isId(ticket.requesterId)) throw new ServiceDeskError('validation', 'The requester is not a GLPI user.');
    // A wrong setting must show up before the ticket exists.
    await knownNames();
    const category = categories[ticket.category] ?? categories.other;
    const { id } = await add('/Ticket', {
      name: ticket.title,
      content: textToHtml(ticket.description),
      type: TICKET_TYPE[ticket.type],
      priority: PRIORITY_LEVEL[ticket.priority],
      urgency: PRIORITY_LEVEL[ticket.priority],
      impact: IMPACT_LEVEL[ticket.impact],
      _users_id_requester: Number(ticket.requesterId),
      ...(category ? { itilcategories_id: category } : {}),
    });
    return savedThen(() => getTicket({ ...call, actorId: ticket.requesterId }, String(id)));
  }

  const connector: TicketConnector = {
    name: 'GLPI',
    numberPrefixes: ['#'],
    // GLPI has no idempotency key: the core looks for the ticket before trying again.
    repeatsSafely: false,
    createTicket,
    getTicket,
    getHistory,
    listTickets: (call, { requesterId, status, limit }) => {
      const criteria = [
        ...(requesterId === undefined ? [] : [{ field: TICKET.requester, searchtype: 'equals', value: requesterId }]),
        ...(status === 'all'
          ? []
          : [{ field: TICKET.status, searchtype: 'equals', value: status === 'open' ? 'notold' : 'old' }]),
      ];
      if (requesterId !== undefined && !isId(requesterId)) return Promise.resolve([]);
      return findTickets(call, criteria, limit, requesterId ?? call.actorId);
    },
    addComment: async (call, id, body) => {
      await comment(call, id, body);
      return savedThen(() => getTicket(call, id));
    },
    reopenTicket: async (call, id, reason) => {
      await followup(call, id, reason, { add_reopen: 1 });
      return savedThen(() => getTicket(call, id));
    },
    resolveTicket: async (call, id, note) => {
      await add('/ITILSolution', timelineItem(call, id, note ?? ''));
      return savedThen(() => getTicket(call, id));
    },
    ...(groups
      ? {
          // Several requests, each skipped if an earlier attempt already did it.
          transferTicket: async (call, id, to) => {
            const links = (await api(GroupLinks, 'GET', `/Ticket/${id}/Group_Ticket`)).filter(
              (l) => l.type === ASSIGNED,
            );
            const target = groups[to.group];
            const other = groups[to.group === 'N1' ? 'N2' : 'N1'];
            if (!links.some((l) => l.groups_id === target)) {
              await add('/Group_Ticket', { tickets_id: Number(id), groups_id: target, type: ASSIGNED });
            }
            return savedThen(async () => {
              for (const link of links) {
                if (link.groups_id === other && other !== target) {
                  await api(z.unknown(), 'DELETE', `/Group_Ticket/${link.id}`);
                }
              }
              const history = await getHistory(call, id);
              if (!history.some((e) => e.kind === 'comment' && e.body === to.summary)) {
                await comment(call, id, to.summary);
              }
              return getTicket(call, id);
            });
          },
        }
      : {}),
  };

  // ─── People ────────────────────────────────────────────────────────────────

  /** Someone who can sign in now: active, not in the bin and within the dates of the account. */
  async function findPerson(id: string, wantedEmail?: string): Promise<Employee | null> {
    if (!isId(id)) return null;
    try {
      const plain = { query: { get_hateoas: 'false' } };
      const [user, emails, analyst, { toIso }] = await Promise.all([
        api(UserAnswer, 'GET', `/User/${id}`, plain),
        api(Emails, 'GET', `/User/${id}/UserEmail`, plain),
        hasAnalystProfile(id),
        session(),
      ]);
      const now = clock().toISOString();
      const started = !user.begin_date || toIso(user.begin_date) <= now;
      const ended = Boolean(user.end_date) && toIso(user.end_date!) <= now;
      if (!user.is_active || user.is_deleted || !started || ended) return null;

      const valid = emails.flatMap(({ email, is_default }) =>
        email && z.email().safeParse(email).success ? [{ email, is_default }] : [],
      );
      const chosen = wantedEmail
        ? valid.find((e) => e.email.toLowerCase() === wantedEmail)
        : (valid.find((e) => e.is_default) ?? valid[0]);
      if (!chosen) return null;
      const fullName = [user.firstname, user.realname].filter(Boolean).join(' ').trim();
      return {
        id: String(user.id),
        name: decodeStored(fullName || user.name),
        email: chosen.email,
        department: 'Not informed',
        role: analyst ? 'analyst' : 'employee',
        supportGroup: null,
      };
    } catch (err) {
      if (isKind(err, 'not_found')) return null;
      throw err;
    }
  }

  return {
    connector,
    people: {
      findById: (id) => findPerson(id),
      findByEmail: async (email) => {
        const wanted = email.trim().toLowerCase();
        if (!wanted) return null;
        const criteria = [{ field: USER.email, searchtype: 'contains', value: `^${wanted}$` }];
        const rows = await search('User', criteria, Object.values(USER), 50);
        // The search has wildcards, and login trusts this answer: only the exact email counts.
        const ids = rows
          .filter((row) => row[USER.email]?.some((e) => e.toLowerCase() === wanted))
          .flatMap((row) => row[USER.id] ?? []);
        const found = (await Promise.all(ids.map((id) => findPerson(id, wanted)))).filter((p) => p !== null);
        // Two active accounts with the same email: nobody can tell who is signing in.
        return found.length === 1 ? found[0]! : null;
      },
    },
  };
}
