import {
  ArticleHitSchema,
  ArticleSchema,
  EmployeeSchema,
  SimilarTicketSchema,
  TicketEventSchema,
  TicketViewSchema,
  type AddCommentInput,
  type Category,
  type ChangeStatusInput,
  type CreateTicketInput,
  type ReopenTicketInput,
  type TicketListFilter,
  type TransferTicketInput,
} from '@sda/domain';
import { createJsonHttp, ServiceDeskError, type JsonHttpOptions, type OnRetry } from '@sda/ticket-desk';
import { z } from 'zod';

export interface ServiceDeskClientOptions extends Omit<JsonHttpOptions, 'headers'> {
  readonly apiKey: string;
  /** Observability: called before each new attempt. `forActor` can replace it for one reply. */
  readonly onRetry?: OnRetry;
}

const TicketEnvelope = z.object({ ticket: TicketViewSchema });

/**
 * Client for the built-in service desk (`services/service-desk`).
 *
 * The service honors the Idempotency-Key, so every write method requires a key (e.g. the id of the
 * confirmed draft) and can be repeated safely. See `createJsonHttp` for timeout, retry and validation.
 */
export function createServiceDeskClient(options: ServiceDeskClientOptions) {
  const { apiKey, onRetry: defaultOnRetry, ...http } = options;
  const request = createJsonHttp({ ...http, headers: { 'x-api-key': apiKey } });
  const enc = encodeURIComponent;

  /** Operations on behalf of an employee (the id comes from the session, never from the LLM). */
  function forActor(actorId: string, opts: { viaAgent?: boolean; onRetry?: OnRetry | undefined } = {}) {
    const base = {
      headers: { 'x-actor-id': actorId, ...(opts.viaAgent ? { 'x-actor-via': 'agent' } : {}) },
      onRetry: opts.onRetry ?? defaultOnRetry,
    };
    return {
      async listTickets(params: { status?: TicketListFilter; requesterId?: string | undefined } = {}) {
        const res = await request(z.object({ tickets: z.array(TicketViewSchema) }), 'GET', '/tickets', {
          ...base,
          query: { status: params.status ?? 'open', requesterId: params.requesterId },
        });
        return res.tickets;
      },
      async getTicket(id: string) {
        return (await request(TicketEnvelope, 'GET', `/tickets/${enc(id)}`, base)).ticket;
      },
      async getTicketEvents(id: string) {
        const res = await request(
          z.object({ events: z.array(TicketEventSchema) }),
          'GET',
          `/tickets/${enc(id)}/events`,
          base,
        );
        return res.events;
      },
      async findSimilar(params: { text: string; category?: Category; requesterId?: string }) {
        const res = await request(z.object({ matches: z.array(SimilarTicketSchema) }), 'GET', '/tickets/similar', {
          ...base,
          query: { text: params.text, category: params.category, requesterId: params.requesterId },
        });
        return res.matches;
      },
      async createTicket(input: CreateTicketInput, idempotencyKey: string) {
        return (await request(TicketEnvelope, 'POST', '/tickets', { ...base, body: input, idempotencyKey })).ticket;
      },
      async addComment(id: string, input: AddCommentInput, idempotencyKey: string) {
        return (
          await request(TicketEnvelope, 'POST', `/tickets/${enc(id)}/comments`, {
            ...base,
            body: input,
            idempotencyKey,
          })
        ).ticket;
      },
      async reopenTicket(id: string, input: ReopenTicketInput, idempotencyKey: string) {
        return (
          await request(TicketEnvelope, 'POST', `/tickets/${enc(id)}/reopen`, { ...base, body: input, idempotencyKey })
        ).ticket;
      },
      async transferTicket(id: string, input: TransferTicketInput, idempotencyKey: string) {
        return (
          await request(TicketEnvelope, 'POST', `/tickets/${enc(id)}/transfer`, {
            ...base,
            body: input,
            idempotencyKey,
          })
        ).ticket;
      },
      async changeStatus(id: string, input: ChangeStatusInput, idempotencyKey: string) {
        return (
          await request(TicketEnvelope, 'POST', `/tickets/${enc(id)}/status`, { ...base, body: input, idempotencyKey })
        ).ticket;
      },
      async getEmployee(id: string) {
        return (await request(z.object({ employee: EmployeeSchema }), 'GET', `/employees/${enc(id)}`, base)).employee;
      },
    };
  }

  return {
    forActor,
    async health(): Promise<boolean> {
      try {
        await request(z.object({ status: z.literal('ok') }), 'GET', '/health');
        return true;
      } catch {
        return false;
      }
    },
    /** Login: looks up the employee by corporate email. Returns null if there is none. */
    async findEmployeeByEmail(email: string) {
      try {
        return (await request(z.object({ employee: EmployeeSchema }), 'GET', '/employees/lookup', { query: { email } }))
          .employee;
      } catch (err) {
        if (err instanceof ServiceDeskError && err.kind === 'not_found') return null;
        throw err;
      }
    },
    async searchArticles(query: string, limit = 3) {
      const res = await request(z.object({ articles: z.array(ArticleHitSchema) }), 'GET', '/kb/search', {
        query: { q: query, limit },
      });
      return res.articles;
    },
    async getArticle(id: string) {
      return (await request(z.object({ article: ArticleSchema }), 'GET', `/kb/articles/${enc(id)}`)).article;
    },
  };
}

export type ServiceDeskClient = ReturnType<typeof createServiceDeskClient>;
export type ActorServiceDeskClient = ReturnType<ServiceDeskClient['forActor']>;
