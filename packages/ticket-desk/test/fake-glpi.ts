import type { GlpiOptions } from '../src';

export const NOW = new Date('2026-10-27T13:00:00Z');
export const TOKEN = 'secret-user-token';

type Json = Record<string, unknown>;
interface Link {
  id: number;
  groups_id: number;
  type: number;
}
interface FakeTicket {
  id: number;
  input: Json;
  status: number;
  requesters: number[];
  openedAt: string;
  updatedAt: string;
  solvedAt: string | null;
  groups: Link[];
  followups: Json[];
  solutions: Json[];
  tasks: Json[];
  log: Json[];
}

const user = (id: number, firstname: string, realname: string, profile: string, more: Json = {}) => ({
  ...{ id, name: firstname.toLowerCase(), firstname, realname, is_active: 1, is_deleted: 0 },
  ...{ begin_date: null, end_date: null, profile, emails: [`${firstname.toLowerCase()}@acme.example`] },
  ...more,
});
const GROUPS: Record<number, string> = { 1: 'Service Desk', 2: 'Service Desk > Infrastructure' };
const CATEGORIES: Record<number, string> = { 5: 'Equipment > Hardware', 6: 'General' };

export interface FakeGlpiOptions {
  /** GLPI 10 encodes <, > and & once more in its answers. */
  readonly version?: 10 | 11;
  /** Minutes between the clock of the server and UTC. */
  readonly offsetMinutes?: number;
  readonly rights?: number;
  /** The right to see the history of a ticket. */
  readonly seesLog?: boolean;
}

/** The part of apirest.php the connector uses, answering like the real GLPI 10, 11 and 12 did. */
export function createFakeGlpi({
  version = 11,
  offsetMinutes = 0,
  rights = 523295,
  seesLog = true,
}: FakeGlpiOptions = {}) {
  const people = [
    user(7, 'Maria', 'Lopes', 'Self-Service'),
    user(8, 'Paulo', 'Reis', 'Self-Service'),
    user(9, 'Ivo', 'Prado', 'Technician'),
    user(20, 'Left', 'Company', 'Technician', { is_active: 0 }),
    user(21, 'Contract', 'Over', 'Technician', { end_date: '2026-10-01 00:00:00' }),
    user(22, 'Twin', 'One', 'Self-Service'),
    user(23, 'Twin', 'Two', 'Self-Service'),
  ];
  const tickets = new Map<number, FakeTicket>();
  const requests: { method: string; path: string; headers: Headers; body: Json | undefined }[] = [];
  const sessions = new Set<string>();
  let now = NOW;
  let next = 1;
  let loseAnswer = false;
  let hidesTickets = false;

  const local = () => new Date(now.getTime() + offsetMinutes * 60_000).toISOString().slice(0, 19).replace('T', ' ');
  const stored = (text: unknown) =>
    version === 10
      ? String(text).replace(/[&<>]/g, (c) => ({ '&': '&#38;', '<': '&#60;', '>': '&#62;' })[c]!)
      : String(text);
  const json = (status: number, body: unknown) => Response.json(body, { status });
  const error = (status: number, code: string, message = '') => json(status, [code, message]);
  /** A list comes as one value when it has only one. */
  const cell = (values: unknown[]) => (values.length === 0 ? null : values.length === 1 ? values[0] : values);

  function searchTickets(q: URLSearchParams) {
    let found = [...tickets.values()].reverse();
    for (let i = 0; q.has(`criteria[${i}][field]`); i++) {
      const value = q.get(`criteria[${i}][value]`)!;
      const field = q.get(`criteria[${i}][field]`);
      found = found.filter((t) => {
        if (field === '2') return String(t.id) === value;
        if (field === '4') return t.requesters.map(String).includes(value);
        if (field === '12') return value === 'old' ? t.status >= 5 : t.status < 5;
        throw new Error(`search field ${field} is not simulated`);
      });
    }
    if (hidesTickets) return [];
    return found.map((t) => ({
      1: stored(t.input['name']),
      2: t.id,
      3: t.input['priority'],
      4: cell(t.requesters.map(String)),
      5: null,
      7: t.input['itilcategories_id'] ? stored(CATEGORIES[Number(t.input['itilcategories_id'])]) : null,
      8: cell(t.groups.map((g) => stored(GROUPS[g.groups_id]))),
      11: t.input['impact'],
      12: t.status,
      14: t.input['type'],
      15: t.openedAt,
      17: t.solvedAt,
      19: t.updatedAt,
      21: stored(t.input['content']),
    }));
  }

  /** Everything done through the API is done by the account of the assistant. */
  function changeStatus(ticket: FakeTicket, status: number, by = 'Assistant (10)') {
    if (ticket.status === status) return;
    const change = { old_value: String(ticket.status), new_value: String(status), user_name: by };
    ticket.log.push({ ...change, id_search_option: 12, date_mod: local() });
    Object.assign(ticket, { status, updatedAt: local(), solvedAt: status === 5 ? local() : null });
  }

  function add(type: string, input: Json): number | null {
    const id = next++;
    if (type === 'Ticket') {
      const at = local();
      const requesters = [Number(input['_users_id_requester'])];
      const empty = { groups: [], followups: [], solutions: [], tasks: [], log: [] };
      tickets.set(id, { id, input, status: 1, requesters, openedAt: at, updatedAt: at, solvedAt: null, ...empty });
      return id;
    }
    const ticket = tickets.get(Number(input['items_id'] ?? input['tickets_id']));
    if (!ticket) return null;
    ticket.updatedAt = local();
    if (type === 'Group_Ticket') {
      if (ticket.groups.some((g) => g.groups_id === input['groups_id'])) return null;
      ticket.groups.push({ id, groups_id: Number(input['groups_id']), type: Number(input['type']) });
      if (ticket.status === 1) changeStatus(ticket, 2);
      return id;
    }
    const item = { id, users_id: input['users_id'], content: stored(input['content']), date_creation: local() };
    if (type === 'ITILFollowup') {
      ticket.followups.push({ ...item, date: local(), is_private: input['is_private'] ?? 0 });
      // Only a pending, solved or closed ticket goes back.
      if (input['add_reopen'] && ticket.status >= 4) changeStatus(ticket, ticket.groups.length ? 2 : 1);
      return id;
    }
    if (type === 'ITILSolution') {
      ticket.solutions.push(item);
      changeStatus(ticket, 5);
      return id;
    }
    throw new Error(`${type} is not simulated`);
  }

  const fetchGlpi: typeof fetch = async (input, init) => {
    const request = new Request(input as URL, init);
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/apirest\.php/, '');
    const body = request.method === 'POST' ? ((await request.json()) as Json) : undefined;
    requests.push({ method: request.method, path, headers: request.headers, body });

    if (path === '/initSession') {
      if (request.headers.get('authorization') !== `user_token ${TOKEN}`) {
        return error(401, 'ERROR_GLPI_LOGIN_USER_TOKEN', 'parameter user_token seems invalid');
      }
      const token = `session-${requests.length}`;
      sessions.add(token);
      const session = {
        glpiID: 10,
        glpi_currenttime: local(),
        glpiactiveprofile: { name: 'Supervisor', ticket: rights },
      };
      return json(200, { session_token: token, session });
    }
    if (!sessions.has(request.headers.get('session-token') ?? '')) {
      return error(401, 'ERROR_SESSION_TOKEN_INVALID', 'session_token seems invalid');
    }
    const [, type = '', id = '', sub] = path.split('/');
    const missing = () => error(404, 'ERROR_ITEM_NOT_FOUND', 'Item not found');

    if (request.method === 'POST') {
      const created = add(type, body!['input'] as Json);
      if (loseAnswer) {
        loseAnswer = false;
        throw new TypeError('connection lost');
      }
      return created === null ? error(400, 'ERROR_GLPI_ADD') : json(201, { id: created, message: '' });
    }
    if (request.method === 'DELETE') {
      for (const t of tickets.values()) t.groups = t.groups.filter((g) => String(g.id) !== id);
      return json(200, [{ [id]: true, message: '' }]);
    }
    if (type === 'search') {
      const q = url.searchParams;
      if (id === 'User') {
        const email = q.get('criteria[0][value]')!.slice(1, -1);
        const like = new RegExp(`^${email.replaceAll('.', '\\.').replaceAll('_', '.')}$`);
        const rows = people.filter((p) => p.emails.some((e) => like.test(e)));
        return json(200, {
          totalcount: rows.length,
          ...(rows.length ? { data: rows.map((p) => ({ 1: p.name, 2: p.id, 5: cell(p.emails) })) } : {}),
        });
      }
      const rows = searchTickets(q);
      const limit = Number(q.get('range')!.split('-')[1]) + 1;
      return json(rows.length > limit ? 206 : 200, {
        totalcount: rows.length,
        ...(rows.length ? { data: rows.slice(0, limit) } : {}),
      });
    }
    if (type === 'Group' || type === 'ITILCategory') {
      const name = (type === 'Group' ? GROUPS : CATEGORIES)[Number(id)];
      return name ? json(200, { id: Number(id), completename: stored(name) }) : missing();
    }
    if (type === 'User') {
      const person = people.find((p) => String(p.id) === id);
      if (!person) return missing();
      const { emails, profile, ...fields } = person;
      if (sub === 'UserEmail') return json(200, emails.map((email, i) => ({ email, is_default: i === 0 ? 1 : 0 }))); // prettier-ignore
      if (sub === 'Profile_User') return json(200, [{ profiles_id: profile }]);
      return json(200, fields);
    }
    const ticket = tickets.get(Number(id));
    if (type !== 'Ticket' || !ticket) return missing();
    if (sub === 'ITILFollowup') return json(200, ticket.followups);
    if (sub === 'ITILSolution') return json(200, ticket.solutions);
    if (sub === 'TicketTask') return json(200, ticket.tasks);
    if (sub === 'Log') return seesLog ? json(200, ticket.log) : error(403, 'ERROR_RIGHT_MISSING');
    if (sub === 'Group_Ticket') return json(200, ticket.groups);
    return missing();
  };

  const options: GlpiOptions = {
    baseUrl: 'https://glpi.acme.example/',
    userToken: TOKEN,
    timeZone: 'America/Sao_Paulo',
    clock: () => now,
    fetch: fetchGlpi,
    sleep: async () => {},
  };
  return {
    options,
    tickets,
    requests,
    people,
    loseNextAnswer: () => (loseAnswer = true),
    hideTickets: (hidden: boolean) => (hidesTickets = hidden),
    endSessions: () => sessions.clear(),
    setNow: (date: Date) => (now = date),
    /** Somebody changes the ticket on the screens of GLPI. */
    setStatus: (id: string, status: number, by: string) => changeStatus(tickets.get(Number(id))!, status, by),
    write: (id: string, type: 'followups' | 'tasks', users_id: number, more: Json = {}) => {
      const ticket = tickets.get(Number(id))!;
      ticket[type].push({ id: next++, users_id, content: 'x', date: local(), is_private: 0, ...more });
      ticket.updatedAt = local();
    },
  };
}
