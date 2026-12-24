import {
  CategorySchema,
  EmployeeRoleSchema,
  ImpactSchema,
  PrioritySchema,
  SupportGroupSchema,
  TicketEventKindSchema,
  TicketSourceSchema,
  TicketStatusSchema,
  TicketTypeSchema,
  type ArticleHit,
  type Employee,
  type Ticket,
  type TicketEvent,
} from '@sda/domain';
import { z } from 'zod';
import type { ConnectorCall, HelpCenter, PeopleDirectory, TicketConnector } from './connector';
import { ServiceDeskError } from './errors';
import { createJsonHttp, type JsonHttpOptions } from './http';

/** Optional parts of the HTTP API, turned on in TICKET_API_FEATURES. */
export const HTTP_API_FEATURES = ['idempotency', 'history', 'reopen', 'transfer', 'resolve', 'articles'] as const;
export type HttpApiFeature = (typeof HTTP_API_FEATURES)[number];

export interface HttpApiOptions extends Omit<JsonHttpOptions, 'headers'> {
  /** Sent as "Authorization: Bearer …". */
  readonly token?: string | undefined;
  readonly numberPrefixes: readonly string[];
  readonly features?: readonly HttpApiFeature[];
}

export interface HttpApi {
  readonly connector: TicketConnector;
  readonly people: PeopleDirectory;
  readonly helpCenter: HelpCenter | undefined;
}

const Id = z.union([z.string().trim().min(1), z.number().int()]).transform(String);
/** Accepts any offset and always gives UTC, so dates can be compared as text. */
const When = z.iso.datetime({ offset: true }).transform((d) => new Date(d).toISOString());

/** Only the first five fields and the opening date are required; the rest has a sensible default. */
const ApiTicketSchema = z
  .object({
    id: Id,
    title: z.string().min(1),
    status: TicketStatusSchema,
    requesterId: Id,
    createdAt: When,
    description: z.string().nullish(),
    type: TicketTypeSchema.nullish(),
    /** The company may have its own categories; unknown ones become "other". */
    category: CategorySchema.nullish().catch('other'),
    priority: PrioritySchema.nullish(),
    priorityReason: z.string().nullish(),
    impact: ImpactSchema.nullish(),
    assignedGroup: SupportGroupSchema.nullish(),
    assigneeId: Id.nullish(),
    source: TicketSourceSchema.nullish(),
    updatedAt: When.nullish(),
    slaReferenceAt: When.nullish(),
    resolvedAt: When.nullish(),
  })
  .transform((t): Ticket => ({
    id: t.id,
    title: t.title,
    status: t.status,
    requesterId: t.requesterId,
    createdAt: t.createdAt,
    description: t.description || t.title,
    type: t.type ?? 'INC',
    category: t.category ?? 'other',
    priority: t.priority ?? 'medium',
    priorityReason: t.priorityReason ?? null,
    impact: t.impact ?? 'individual',
    assignedGroup: t.assignedGroup ?? null,
    assigneeId: t.assigneeId ?? null,
    source: t.source ?? 'portal',
    updatedAt: t.updatedAt ?? t.createdAt,
    slaReferenceAt: t.slaReferenceAt ?? t.createdAt,
    resolvedAt: t.resolvedAt ?? null,
  }));
const TicketEnvelope = z.object({ ticket: ApiTicketSchema });

const PersonEnvelope = z.object({
  person: z
    .object({
      id: Id,
      name: z.string().min(1),
      email: z.email(),
      department: z.string().nullish(),
      role: EmployeeRoleSchema.nullish(),
      supportGroup: SupportGroupSchema.nullish(),
    })
    .transform((p): Employee => ({
      id: p.id,
      name: p.name,
      email: p.email,
      department: p.department || 'Not informed',
      role: p.role ?? 'employee',
      supportGroup: p.supportGroup ?? null,
    })),
});

const HistoryEnvelope = z.object({
  events: z.array(
    z.object({ at: When, kind: TicketEventKindSchema.default('comment'), body: z.string().nullable().default(null) }),
  ),
});

const ArticlesEnvelope = z.object({
  articles: z.array(
    z
      .object({
        id: Id,
        title: z.string().min(1),
        body: z.string().min(1),
        category: CategorySchema.nullish().catch('other'),
        tags: z.array(z.string()).nullish(),
        /** Relevance from 0 to 1. */
        score: z.number().nullish(),
      })
      .transform((a): ArticleHit => ({
        ...a,
        category: a.category ?? 'other',
        tags: a.tags ?? [],
        score: a.score ?? 0.5,
      })),
  ),
});

/**
 * Connector for a system of the company itself: any service that answers the small HTTP API
 * described in docs/connectors.md. The endpoints can be a thin layer in front of what already exists.
 */
export function createHttpApi(options: HttpApiOptions): HttpApi {
  const { token, numberPrefixes, features = [], ...http } = options;
  const send = createJsonHttp({ ...http, headers: token ? { authorization: `Bearer ${token}` } : {} });
  const has = (feature: HttpApiFeature) => features.includes(feature);
  const enc = encodeURIComponent;

  const post = async (call: ConnectorCall, path: string, body: unknown, key: string) => {
    const { ticket } = await send(TicketEnvelope, 'POST', path, {
      body,
      headers: { 'x-actor-id': call.actorId },
      // The key also turns on the automatic retry, so it only goes to a system that honors it.
      ...(has('idempotency') ? { idempotencyKey: key } : {}),
      onRetry: call.onRetry,
    });
    return ticket;
  };
  const read = (call: ConnectorCall) => ({ headers: { 'x-actor-id': call.actorId }, onRetry: call.onRetry });

  const connector: TicketConnector = {
    name: 'HTTP API',
    numberPrefixes,
    repeatsSafely: has('idempotency'),
    createTicket: (call, ticket, key) => post(call, '/tickets', ticket, key),
    getTicket: async (call, id) => (await send(TicketEnvelope, 'GET', `/tickets/${enc(id)}`, read(call))).ticket,
    listTickets: async (call, { requesterId, status, limit }) =>
      (
        await send(z.object({ tickets: z.array(ApiTicketSchema) }), 'GET', '/tickets', {
          ...read(call),
          query: { requesterId, status, limit },
        })
      ).tickets,
    addComment: (call, id, body, key) => post(call, `/tickets/${enc(id)}/comments`, { body }, key),
    ...(has('reopen')
      ? { reopenTicket: (call, id, reason, key) => post(call, `/tickets/${enc(id)}/reopen`, { reason }, key) }
      : {}),
    ...(has('transfer')
      ? { transferTicket: (call, id, to, key) => post(call, `/tickets/${enc(id)}/transfer`, to, key) }
      : {}),
    ...(has('resolve')
      ? { resolveTicket: (call, id, note, key) => post(call, `/tickets/${enc(id)}/resolve`, { note }, key) }
      : {}),
    ...(has('history')
      ? {
          getHistory: async (call, id) => {
            const { events } = await send(HistoryEnvelope, 'GET', `/tickets/${enc(id)}/events`, read(call));
            return events.map((e, i): TicketEvent => ({
              ...e,
              id: i + 1,
              ticketId: id,
              actorType: 'system',
              actorId: null,
            }));
          },
        }
      : {}),
  };

  async function person(path: string, query?: Record<string, string>): Promise<Employee | null> {
    try {
      return (await send(PersonEnvelope, 'GET', path, query ? { query } : {})).person;
    } catch (err) {
      if (err instanceof ServiceDeskError && err.kind === 'not_found') return null;
      throw err;
    }
  }

  return {
    connector,
    people: {
      findById: (id) => person(`/people/${enc(id)}`),
      findByEmail: async (email) => {
        const found = await person('/people', { email });
        // Login trusts this answer, so an API that ignores the filter must not sign in someone else.
        return found && found.email.toLowerCase() === email.trim().toLowerCase() ? found : null;
      },
    },
    helpCenter: has('articles')
      ? {
          search: async (q, limit) =>
            (await send(ArticlesEnvelope, 'GET', '/articles', { query: { q, limit } })).articles,
        }
      : undefined,
  };
}
