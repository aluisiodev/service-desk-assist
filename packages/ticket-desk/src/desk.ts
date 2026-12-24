import {
  AddCommentInputSchema,
  blockingDuplicate,
  canReopen,
  CreateTicketInputSchema,
  isOpenStatus,
  rankSimilarTickets,
  ReopenTicketInputSchema,
  ResolveTicketInputSchema,
  TICKET_LIST_LIMIT,
  toTicketView,
  TransferTicketInputSchema,
  WORKSPACE_ACTOR_ID,
  type AddCommentInput,
  type ArticleHit,
  type Category,
  type CreateTicketInput,
  type Employee,
  type ReopenTicketInput,
  type ResolveTicketInput,
  type SimilarTicket,
  type SupportPolicy,
  type Ticket,
  type TicketEvent,
  type TicketListFilter,
  type TicketView,
  type TransferTicketInput,
} from '@sda/domain';
import type { ConnectorCall, HelpCenter, PeopleDirectory, TicketConnector } from './connector';
import { ServiceDeskError } from './errors';
import type { OnRetry } from './http';
import type { OperationLog } from './operation-log';
import { createTicketNumbers, type TicketNumbers } from './ticket-numbers';

export interface TicketDeskDeps {
  readonly connector: TicketConnector;
  readonly people: PeopleDirectory;
  /** Without a help center, the search finds nothing and the conversation goes on. */
  readonly helpCenter?: HelpCenter | undefined;
  readonly operations: OperationLog;
  readonly clock?: () => Date;
  /** Working hours and deadlines of the company. */
  readonly policy?: SupportPolicy;
}

export interface ActorOptions {
  /** The assistant acts for the person and only ever sees that person's tickets, even an analyst's. */
  readonly viaAgent?: boolean;
  readonly onRetry?: OnRetry | undefined;
}

/** Ticket operations on behalf of one person (the id comes from the session, never from the LLM). */
export interface ActorTicketDesk {
  listTickets(params?: { status?: TicketListFilter; requesterId?: string }): Promise<TicketView[]>;
  getTicket(id: string): Promise<TicketView>;
  getTicketEvents(id: string): Promise<TicketEvent[]>;
  findSimilar(params: { text: string; category?: Category; requesterId?: string }): Promise<SimilarTicket[]>;
  createTicket(input: CreateTicketInput, key: string): Promise<TicketView>;
  addComment(id: string, input: AddCommentInput, key: string): Promise<TicketView>;
  reopenTicket(id: string, input: ReopenTicketInput, key: string): Promise<TicketView>;
  transferTicket(id: string, input: TransferTicketInput, key: string): Promise<TicketView>;
  /** Analysts only, and never through the assistant. */
  resolveTicket(id: string, input: ResolveTicketInput, key: string): Promise<TicketView>;
}

export interface TicketDesk {
  readonly name: string;
  readonly numbers: TicketNumbers;
  /** Can the system mark a ticket as resolved? */
  readonly canResolve: boolean;
  forActor(actorId: string, options?: ActorOptions): ActorTicketDesk;
  findEmployeeByEmail(email: string): Promise<Employee | null>;
  searchArticles(query: string, limit?: number): Promise<ArticleHit[]>;
}

/** How long a role is trusted before asking the directory again. */
const ROLE_TTL_MS = 5 * 60_000;
/** The clock of the ticket system may be a little behind ours. */
const CLOCK_SKEW_MS = 2 * 60_000;

const conflict = (code: string, message: string, details?: unknown) =>
  new ServiceDeskError('conflict', message, { code, details });

/** Did the system say no (nothing was done), or is it impossible to know? */
const wasRefused = (err: unknown): boolean =>
  err instanceof ServiceDeskError &&
  (['not_found', 'forbidden', 'unauthorized', 'conflict', 'validation'] as string[]).includes(err.kind);

/**
 * The ticket core: the rules that must hold whatever the ticket system is.
 *
 * - Privacy: employees only see their own tickets; someone else's is "not found".
 * - Duplicates: a ticket almost identical to an open one is refused.
 * - Safe repeats: the same key never creates two tickets, even if the system does not help.
 * - Deadlines and the reopening window, always calculated here.
 * - Optional features: what the system does not have is hidden or replaced.
 */
export function createTicketDesk(deps: TicketDeskDeps): TicketDesk {
  const { connector, people, operations } = deps;
  const clock = deps.clock ?? (() => new Date());
  const numbers = createTicketNumbers(connector.numberPrefixes);
  const roles = new Map<string, { readonly analyst: boolean; readonly until: number }>();

  const view = (ticket: Ticket): TicketView => {
    const v = toTicketView(ticket, clock(), deps.policy);
    return connector.reopenTicket ? v : { ...v, canReopen: false };
  };

  async function isAnalyst(actorId: string): Promise<boolean> {
    if (actorId === WORKSPACE_ACTOR_ID) return true;
    const now = clock().getTime();
    const known = roles.get(actorId);
    if (known && known.until > now) return known.analyst;
    const analyst = (await people.findById(actorId))?.role === 'analyst';
    roles.set(actorId, { analyst, until: now + ROLE_TTL_MS });
    return analyst;
  }

  function forActor(actorId: string, options: ActorOptions = {}): ActorTicketDesk {
    const call: ConnectorCall = { actorId, viaAgent: options.viaAgent ?? false, onRetry: options.onRetry };
    const seesEveryone = async () => !call.viaAgent && (await isAnalyst(actorId));

    /** "Not found" instead of "forbidden", so it does not reveal that the number exists. */
    async function loadVisible(id: string): Promise<Ticket> {
      const missing = () => new ServiceDeskError('not_found', `Ticket ${id} not found.`, { code: 'not_found' });
      const normalized = numbers.normalize(id);
      if (!normalized) throw missing();
      const ticket = await connector.getTicket(call, normalized);
      if (ticket.requesterId !== actorId && !(await seesEveryone())) throw missing();
      return ticket;
    }

    async function resolveRequester(requesterId: string | undefined): Promise<string> {
      if (requesterId === undefined || requesterId === actorId) return actorId;
      if (!(await seesEveryone())) {
        throw new ServiceDeskError('forbidden', 'You can only view and open your own tickets.', { code: 'forbidden' });
      }
      return requesterId;
    }

    /** The filters are repeated here: privacy does not depend on the system honoring them. */
    async function list(requesterId: string | undefined, status: TicketListFilter): Promise<Ticket[]> {
      const tickets = await connector.listTickets(call, { requesterId, status, limit: TICKET_LIST_LIMIT });
      return tickets.filter(
        (t) =>
          (requesterId === undefined || t.requesterId === requesterId) &&
          (status === 'all' || isOpenStatus(t.status) === (status === 'open')),
      );
    }

    async function similar(requesterId: string, problem: { text: string; category?: string }) {
      const found = rankSimilarTickets(await list(requesterId, 'all'), problem, clock(), deps.policy);
      return connector.reopenTicket ? found : found.filter((m) => m.reason === 'open_duplicate');
    }

    /**
     * Runs a write at most once per key.
     * `run` does the checks and the write; `repeat` handles an earlier attempt without an answer.
     */
    async function once(
      key: string,
      run: () => Promise<Ticket>,
      repeat: (firstTriedAt: Date) => Promise<Ticket>,
    ): Promise<TicketView> {
      const op = { actorId, key };
      const now = clock();
      const begun = await operations.begin(op, now);
      if (begun.state === 'done') return view(await connector.getTicket(call, begun.ticketId));
      if (begun.state === 'busy' && !connector.repeatsSafely) {
        throw new ServiceDeskError('unavailable', 'This request is already being processed. Try again shortly.', {
          code: 'in_progress',
        });
      }
      let ticket: Ticket;
      try {
        ticket = begun.state === 'new' ? await run() : await repeat(begun.state === 'retry' ? begun.firstTriedAt : now);
      } catch (err) {
        // The first attempt may still be running (or may have worked): only its owner can release the key.
        if (begun.state !== 'busy') await (wasRefused(err) ? operations.forget(op) : operations.uncertain(op));
        throw err;
      }
      await operations.done(op, ticket.id);
      return view(ticket);
    }

    async function commentOnce(id: string, body: string, key: string, check: (t: Ticket) => void) {
      const run = async () => {
        const ticket = await loadVisible(id);
        check(ticket);
        return connector.addComment(call, ticket.id, body, key);
      };
      return once(key, run, async (firstTriedAt) => {
        const ticket = await loadVisible(id);
        if (connector.repeatsSafely) return connector.addComment(call, ticket.id, body, key);
        const since = firstTriedAt.getTime() - CLOCK_SKEW_MS;
        const history = (await connector.getHistory?.(call, ticket.id)) ?? [];
        const saved = history.some(
          (e) => e.kind === 'comment' && e.body?.trim() === body && new Date(e.at).getTime() >= since,
        );
        return saved ? ticket : run();
      });
    }

    const checkOpenForComment = (ticket: Ticket) => {
      if (isOpenStatus(ticket.status)) return;
      const reopenable = view(ticket).canReopen;
      throw conflict(
        'ticket_closed',
        reopenable
          ? `Ticket ${ticket.id} is resolved. It can be reopened (up to 7 days after it was resolved).`
          : `Ticket ${ticket.id} is closed. Open a new ticket.`,
        { canReopen: reopenable },
      );
    };
    const checkOpenForTransfer = (ticket: Ticket) => {
      if (!isOpenStatus(ticket.status)) {
        throw conflict('ticket_closed', `Ticket ${ticket.id} is not open; there is nothing to transfer.`);
      }
    };

    return {
      async listTickets({ status = 'open', requesterId } = {}) {
        const everyone = requesterId === undefined && (await seesEveryone());
        return (await list(everyone ? undefined : await resolveRequester(requesterId), status)).map(view);
      },

      async getTicket(id) {
        return view(await loadVisible(id));
      },

      async getTicketEvents(id) {
        const ticket = await loadVisible(id);
        return (await connector.getHistory?.(call, ticket.id)) ?? [];
      },

      async findSimilar({ text, category, requesterId }) {
        return similar(await resolveRequester(requesterId), { text, ...(category ? { category } : {}) });
      },

      async createTicket(input, key) {
        const { confirmedNotDuplicate, requesterId: asked, ...fields } = CreateTicketInputSchema.parse(input);
        const requesterId = await resolveRequester(asked);
        const create = () => connector.createTicket(call, { ...fields, requesterId }, key);
        return once(
          key,
          async () => {
            if (!confirmedNotDuplicate) {
              const problem = { text: `${fields.title} ${fields.description}`, category: fields.category };
              const duplicate = blockingDuplicate(await similar(requesterId, problem));
              if (duplicate) {
                throw conflict(
                  'possible_duplicate',
                  `There is already an open ticket, ${duplicate.ticket.id}, about a similar problem. Update it instead of opening another one.`,
                  { ticketId: duplicate.ticket.id, score: duplicate.score },
                );
              }
            }
            return create();
          },
          async (firstTriedAt) => {
            if (connector.repeatsSafely) return create();
            const since = firstTriedAt.getTime() - CLOCK_SKEW_MS;
            const created = (await list(requesterId, 'all')).find(
              (t) => t.title.trim() === fields.title && new Date(t.createdAt).getTime() >= since,
            );
            return created ?? create();
          },
        );
      },

      async addComment(id, input, key) {
        return commentOnce(id, AddCommentInputSchema.parse(input).body, key, checkOpenForComment);
      },

      async reopenTicket(id, input, key) {
        const { reason } = ReopenTicketInputSchema.parse(input);
        const reopen = connector.reopenTicket?.bind(connector);
        if (!reopen) {
          throw conflict('reopen_not_supported', 'This ticket system does not reopen tickets. Open a new ticket.');
        }
        const run = async () => {
          const ticket = await loadVisible(id);
          if (ticket.status !== 'resolved') {
            throw conflict('not_resolved', `Ticket ${ticket.id} is not resolved, so it does not need to be reopened.`);
          }
          if (!canReopen(ticket, clock())) {
            throw conflict(
              'reopen_window_expired',
              `Ticket ${ticket.id} was resolved more than 7 days ago. Open a new ticket.`,
            );
          }
          return reopen(call, ticket.id, reason, key);
        };
        return once(key, run, async () => {
          const ticket = await loadVisible(id);
          if (connector.repeatsSafely) return reopen(call, ticket.id, reason, key);
          return isOpenStatus(ticket.status) ? ticket : run();
        });
      },

      async transferTicket(id, input, key) {
        const to = TransferTicketInputSchema.parse(input);
        const transfer = connector.transferTicket?.bind(connector);
        if (!transfer) {
          return commentOnce(id, `Transferred to ${to.group}. ${to.summary}`, key, checkOpenForTransfer);
        }
        const run = async () => {
          const ticket = await loadVisible(id);
          checkOpenForTransfer(ticket);
          return transfer(call, ticket.id, to, key);
        };
        // Transferring twice to the same group changes nothing, so it can simply be sent again.
        return once(key, run, async () =>
          connector.repeatsSafely ? transfer(call, (await loadVisible(id)).id, to, key) : run(),
        );
      },

      async resolveTicket(id, input, key) {
        const { note } = ResolveTicketInputSchema.parse(input);
        if (!(await seesEveryone())) {
          throw new ServiceDeskError('forbidden', 'Only analysts can resolve a ticket.', { code: 'forbidden' });
        }
        const resolve = connector.resolveTicket?.bind(connector);
        if (!resolve) {
          throw conflict('resolve_not_supported', 'This ticket system does not let the console resolve tickets.');
        }
        const run = async () => {
          const ticket = await loadVisible(id);
          if (!isOpenStatus(ticket.status)) {
            throw conflict('ticket_closed', `Ticket ${ticket.id} is already ${ticket.status}.`);
          }
          return resolve(call, ticket.id, note || undefined, key);
        };
        return once(key, run, async () => {
          const ticket = await loadVisible(id);
          if (connector.repeatsSafely) return resolve(call, ticket.id, note || undefined, key);
          return isOpenStatus(ticket.status) ? run() : ticket;
        });
      },
    };
  }

  return {
    name: connector.name,
    numbers,
    canResolve: connector.resolveTicket !== undefined,
    forActor,
    findEmployeeByEmail: (email) => people.findByEmail(email),
    searchArticles: async (query, limit = 3) => (await deps.helpCenter?.search(query, limit)) ?? [],
  };
}
