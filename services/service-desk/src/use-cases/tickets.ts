import {
  canReopen,
  isOpenStatus,
  textSimilarity,
  toTicketView,
  type AddCommentInput,
  type BusinessCalendar,
  type ChangeStatusInput,
  type CreateTicketInputSchema,
  type ReopenTicketInput,
  type SimilarTicket,
  type Ticket,
  type TicketListFilter,
  type TicketView,
  type TransferTicketInput,
} from '@sda/domain';
import type { z } from 'zod';
import type { Actor, Repositories } from '../context';
import { conflict, forbidden, notFound } from '../errors';
import type { EventActor, TicketChanges } from '../repositories/tickets';

/**
 * Use cases of the ticket service. Each function receives the context (repositories,
 * clock, actor) and applies the Appendix A rules that belong to the ticket system:
 * privacy, duplicates, reopening and deadlines. HTTP routes only translate input/output.
 */
export interface UseCaseContext {
  readonly repos: Repositories;
  readonly now: Date;
  readonly actor: Actor;
  readonly calendar?: BusinessCalendar | undefined;
}

/** Above this, a new ticket is considered a duplicate of an open one. */
export const DUPLICATE_BLOCK_THRESHOLD = 0.8;
/** Above this, the ticket shows up as a candidate for duplicate/reopening. */
export const SIMILAR_SUGGEST_THRESHOLD = 0.4;
const CATEGORY_BONUS = 0.15;

const isAnalyst = (actor: Actor) => actor.employee.role === 'analyst';

function eventActor(actor: Actor): EventActor {
  if (actor.viaAgent) return { type: 'agent', id: actor.employee.id };
  return { type: isAnalyst(actor) ? 'analyst' : 'employee', id: actor.employee.id };
}

const view = (ctx: UseCaseContext, ticket: Ticket): TicketView => toTicketView(ticket, ctx.now, ctx.calendar);

/**
 * Fetches a ticket respecting privacy: employees only see their own.
 * Answers "not found" (instead of "forbidden") so it does not reveal that the number exists.
 */
async function loadVisible(ctx: UseCaseContext, id: string): Promise<Ticket> {
  const ticket = await ctx.repos.tickets.findById(id.trim().toUpperCase());
  if (!ticket || (!isAnalyst(ctx.actor) && ticket.requesterId !== ctx.actor.employee.id)) {
    throw notFound(`Ticket ${id} not found.`);
  }
  return ticket;
}

function resolveRequester(ctx: UseCaseContext, requesterId: string | undefined): string {
  if (requesterId === undefined || requesterId === ctx.actor.employee.id) return ctx.actor.employee.id;
  if (!isAnalyst(ctx.actor)) throw forbidden('You can only view and open your own tickets.');
  return requesterId;
}

// ─── Queries ─────────────────────────────────────────────────────────────────

export async function listTickets(
  ctx: UseCaseContext,
  params: { filter: TicketListFilter; requesterId?: string | undefined },
): Promise<TicketView[]> {
  const requesterId =
    params.requesterId === undefined && isAnalyst(ctx.actor) ? undefined : resolveRequester(ctx, params.requesterId);
  const tickets = await ctx.repos.tickets.list({ filter: params.filter, ...(requesterId ? { requesterId } : {}) });
  return tickets.map((t) => view(ctx, t));
}

export async function getTicket(ctx: UseCaseContext, id: string): Promise<TicketView> {
  return view(ctx, await loadVisible(ctx, id));
}

export async function getTicketEvents(ctx: UseCaseContext, id: string) {
  const ticket = await loadVisible(ctx, id);
  return ctx.repos.tickets.listEvents(ticket.id);
}

/**
 * Duplicate candidates for a problem described in free text: open tickets (update instead
 * of duplicating) and tickets resolved up to 7 days ago (can be reopened).
 */
export async function findSimilarTickets(
  ctx: UseCaseContext,
  params: { text: string; category?: string | undefined; requesterId?: string | undefined },
): Promise<SimilarTicket[]> {
  const requesterId = resolveRequester(ctx, params.requesterId);
  const tickets = await ctx.repos.tickets.list({ requesterId, filter: 'all', limit: 200 });
  const matches: SimilarTicket[] = [];
  for (const ticket of tickets) {
    const open = isOpenStatus(ticket.status);
    if (!open && !canReopen(ticket, ctx.now)) continue;
    let score = textSimilarity(params.text, `${ticket.title} ${ticket.description}`);
    if (params.category !== undefined && params.category === ticket.category) score += CATEGORY_BONUS;
    score = Math.min(1, Math.round(score * 100) / 100);
    if (score < SIMILAR_SUGGEST_THRESHOLD) continue;
    matches.push({ ticket: view(ctx, ticket), score, reason: open ? 'open_duplicate' : 'reopenable' });
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, 5);
}

// ─── Commands ────────────────────────────────────────────────────────────────

export type CreateTicketCommand = z.output<typeof CreateTicketInputSchema>;

export async function createTicket(ctx: UseCaseContext, input: CreateTicketCommand): Promise<TicketView> {
  const requesterId = resolveRequester(ctx, input.requesterId);
  const requester = await ctx.repos.employees.findById(requesterId);
  if (!requester) throw notFound(`Employee ${requesterId} not found.`);

  if (!input.confirmedNotDuplicate) {
    const duplicates = (
      await findSimilarTickets(ctx, {
        text: `${input.title} ${input.description}`,
        category: input.category,
        requesterId,
      })
    ).filter((m) => m.reason === 'open_duplicate' && m.score >= DUPLICATE_BLOCK_THRESHOLD);
    const best = duplicates[0];
    if (best) {
      throw conflict(
        'possible_duplicate',
        `There is already an open ticket, ${best.ticket.id}, about a similar problem. Update it instead of opening another one.`,
        { ticketId: best.ticket.id, score: best.score },
      );
    }
  }

  const at = ctx.now.toISOString();
  const ticket = await ctx.repos.tickets.create(
    {
      type: input.type,
      category: input.category,
      title: input.title,
      description: input.description,
      priority: input.priority,
      priorityReason: input.priorityReason ?? null,
      impact: input.impact,
      status: 'awaiting_analyst',
      requesterId,
      assignedGroup: 'N1',
      assigneeId: null,
      source: isAnalyst(ctx.actor) && !ctx.actor.viaAgent ? 'analyst' : input.source,
      createdAt: at,
      updatedAt: at,
      slaReferenceAt: at,
      resolvedAt: null,
    },
    { kind: 'created', body: null, actor: eventActor(ctx.actor) },
  );
  return view(ctx, ticket);
}

/**
 * Adds information to an open ticket. If support was waiting for the employee's reply,
 * the ticket goes back to the queue and the clock restarts. An analyst's reply also restarts
 * the clock (the SLA applies to every update).
 */
export async function addComment(ctx: UseCaseContext, id: string, input: AddCommentInput): Promise<TicketView> {
  const ticket = await loadVisible(ctx, id);
  if (!isOpenStatus(ticket.status)) {
    throw conflict(
      'ticket_closed',
      canReopen(ticket, ctx.now)
        ? `Ticket ${ticket.id} is resolved. It can be reopened (up to 7 days after it was resolved).`
        : `Ticket ${ticket.id} is closed. Open a new ticket.`,
      { canReopen: canReopen(ticket, ctx.now) },
    );
  }
  const at = ctx.now.toISOString();
  const changes: TicketChanges = {};
  if (isAnalyst(ctx.actor) && !ctx.actor.viaAgent) {
    changes.slaReferenceAt = at;
  } else if (ticket.status === 'awaiting_user') {
    changes.status = 'awaiting_analyst';
    changes.slaReferenceAt = at;
  }
  const updated = await ctx.repos.tickets.update(
    ticket.id,
    changes,
    { kind: 'comment', body: input.body, actor: eventActor(ctx.actor) },
    at,
  );
  return view(ctx, updated);
}

export async function reopenTicket(ctx: UseCaseContext, id: string, input: ReopenTicketInput): Promise<TicketView> {
  const ticket = await loadVisible(ctx, id);
  if (ticket.status !== 'resolved') {
    throw conflict('not_resolved', `Ticket ${ticket.id} is not resolved, so it does not need to be reopened.`);
  }
  if (!canReopen(ticket, ctx.now)) {
    throw conflict(
      'reopen_window_expired',
      `Ticket ${ticket.id} was resolved more than 7 days ago. Open a new ticket.`,
    );
  }
  const at = ctx.now.toISOString();
  const updated = await ctx.repos.tickets.update(
    ticket.id,
    { status: 'awaiting_analyst', resolvedAt: null, slaReferenceAt: at, assigneeId: null },
    { kind: 'reopened', body: input.reason, actor: eventActor(ctx.actor) },
    at,
  );
  return view(ctx, updated);
}

/** Routes the ticket to an analyst group, along with the case summary. */
export async function transferTicket(ctx: UseCaseContext, id: string, input: TransferTicketInput): Promise<TicketView> {
  const ticket = await loadVisible(ctx, id);
  if (!isOpenStatus(ticket.status)) {
    throw conflict('ticket_closed', `Ticket ${ticket.id} is not open; there is nothing to transfer.`);
  }
  const at = ctx.now.toISOString();
  const updated = await ctx.repos.tickets.update(
    ticket.id,
    {
      assignedGroup: input.group,
      assigneeId: null,
      ...(ticket.status === 'awaiting_user' ? { status: 'awaiting_analyst' as const } : {}),
    },
    { kind: 'transferred', body: `Transferred to ${input.group}. ${input.summary}`, actor: eventActor(ctx.actor) },
    at,
  );
  return view(ctx, updated);
}

/** Status change made by an analyst (take, ask for information, resolve…). */
export async function changeTicketStatus(
  ctx: UseCaseContext,
  id: string,
  input: ChangeStatusInput,
): Promise<TicketView> {
  if (!isAnalyst(ctx.actor)) throw forbidden('Only analysts can change the status of a ticket.');
  const ticket = await loadVisible(ctx, id);
  if (ticket.status === input.status) return view(ctx, ticket);

  const at = ctx.now.toISOString();
  const changes: TicketChanges = { status: input.status, slaReferenceAt: at };
  if (input.status === 'resolved') changes.resolvedAt = at;
  else if (isOpenStatus(input.status)) changes.resolvedAt = null;
  if (input.status === 'in_progress') changes.assigneeId = ctx.actor.employee.id;

  const updated = await ctx.repos.tickets.update(
    ticket.id,
    changes,
    {
      kind: 'status_changed',
      body: input.note ?? `Status: ${ticket.status} → ${input.status}`,
      actor: eventActor(ctx.actor),
    },
    at,
  );
  return view(ctx, updated);
}
