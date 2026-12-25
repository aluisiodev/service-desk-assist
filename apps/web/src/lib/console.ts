import {
  ClosedBySchema,
  ConversationStatusSchema,
  HANDOFF_REASON_LABELS,
  HandoffReasonSchema,
  isOpenStatus,
  isUrgentHandoff,
  SupportGroupSchema,
  type SupportGroup,
} from '@sda/domain';
import { z } from 'zod';
import type { ScreenLabel } from './i18n';
import { ChatMessageSchema, TicketSummarySchema, type ChatMessage, type TicketSummary } from './chat';

/**
 * Contract of the analyst console, shared between server and
 * browser. The queue labels are derived here, by pure, tested functions.
 */

export const QUEUE_FILTERS = ['all', 'for_you', 'with_agent', 'mine'] as const;
export type QueueFilter = (typeof QUEUE_FILTERS)[number];

export const QUEUE_FILTER_LABELS = {
  all: 'All',
  for_you: 'For you',
  with_agent: 'With agent',
  mine: 'Mine',
} as const satisfies Record<QueueFilter, ScreenLabel>;

/** Handoff data: why, to whom, how confident and until when to reply. */
export const HandoffInfoSchema = z.object({
  reason: HandoffReasonSchema,
  group: SupportGroupSchema,
  confidence: z.number().nullable(),
  at: z.string(),
  /** Until when an analyst should talk to the employee (1 h if critical, 2 business hours otherwise). */
  dueAt: z.string(),
  ticketId: z.string().nullable(),
  summary: z.string(),
});
export type HandoffInfo = z.infer<typeof HandoffInfoSchema>;

export const QueueItemSchema = z.object({
  id: z.string(),
  employee: z.object({ id: z.string(), name: z.string(), email: z.string(), department: z.string() }),
  status: ConversationStatusSchema,
  assignedAnalystId: z.string().nullable(),
  assignedAnalystName: z.string().nullable(),
  handoff: HandoffInfoSchema.nullable(),
  closedBy: ClosedBySchema.nullable(),
  closedAt: z.string().nullable(),
  lastMessageAt: z.string(),
  preview: z.string().nullable(),
  employeeMessageCount: z.number().int(),
  messageLimit: z.number().int(),
  createdAt: z.string(),
});
export type QueueItem = z.infer<typeof QueueItemSchema>;

export const QueueSchema = z.object({ items: z.array(QueueItemSchema) });
export type Queue = z.infer<typeof QueueSchema>;

export const ConsoleSnapshotSchema = z.object({
  conversation: QueueItemSchema,
  messages: z.array(ChatMessageSchema),
  /** Analyst replies that are in a ticket: message → ticket. The others are only in the chat. */
  savedReplies: z.record(z.string(), z.string()),
});
export type ConsoleSnapshot = z.infer<typeof ConsoleSnapshotSchema>;

export const EmployeeTicketsSchema = z.object({
  tickets: z.array(TicketSummarySchema),
  /** Does the ticket system let the console resolve tickets? */
  canResolve: z.boolean(),
});
export type EmployeeTickets = z.infer<typeof EmployeeTicketsSchema>;

export const CONSOLE_ACTIONS = ['assume', 'return', 'close'] as const;
export type ConsoleAction = (typeof CONSOLE_ACTIONS)[number];

export const AnalystMessageInputSchema = z.object({
  text: z.string().trim().min(1, 'Write a message.').max(2000, 'Message too long (max. 2000 characters).'),
  /** Open ticket of the employee that the reply updates. Without it, only the conversation has the reply. */
  ticketId: z.string().min(1).max(64).optional(),
});

export const AnalystReplySchema = z.object({
  message: ChatMessageSchema,
  /** Ticket that has the reply now; null if it is only in the chat. */
  savedTo: z.string().nullable(),
  /** The employee always gets the reply; this says why it may not be in the ticket. */
  ticketWarning: z.string().nullable(),
});
export type AnalystReply = z.infer<typeof AnalystReplySchema>;

/** Saves a reply that was already sent: the analyst forgot to, or the ticket system was down. */
export const SaveReplyRequestSchema = z.object({ ticketId: z.string().min(1).max(64) });
export const SavedReplySchema = z.object({ ticketId: z.string() });
export type SavedReply = z.infer<typeof SavedReplySchema>;

export const ResolveTicketRequestSchema = z.object({
  /** How it was solved: goes to the ticket history and to the employee. */
  note: z.string().trim().max(1000, 'Note too long (max. 1000 characters).').optional(),
  /** Same value when the same request is sent again, so the ticket is resolved only once. */
  requestId: z.string().min(1).max(64),
});
export type ResolveTicketRequest = z.infer<typeof ResolveTicketRequestSchema>;

/** Tickets that a reply can update: the open ones or, while the list is not here, the ones we know of. */
export function replyTicketOptions(
  item: QueueItem,
  tickets: readonly TicketSummary[] | null,
  chosen: string | undefined,
): readonly { readonly id: string; readonly title: string | null }[] {
  if (tickets) return tickets.filter((t) => isOpenStatus(t.status)).map(({ id, title }) => ({ id, title }));
  const known = [item.handoff?.ticketId, chosen].filter((id) => typeof id === 'string');
  return [...new Set(known)].map((id) => ({ id, title: null }));
}

/**
 * The ticket offered next to the reply: the one the analyst chose or the one behind the handoff, if
 * it is still open. It is only a suggestion: a reply updates the ticket when the analyst says so.
 */
export function replyTicket(
  item: QueueItem,
  options: readonly { readonly id: string }[],
  chosen: string | undefined,
): string | null {
  const wanted = chosen ?? item.handoff?.ticketId;
  return options.find((o) => o.id === wanted)?.id ?? null;
}

/**
 * Did this analyst answer without saving anything to a ticket, with one still open? Worth saying
 * when they finish, because the ticket stays without a record and may show as overdue.
 */
export const leftNothingInTicket = (
  messages: readonly Pick<ChatMessage, 'id' | 'role' | 'authorName'>[],
  savedReplies: Readonly<Record<string, string>>,
  analystName: string,
  openTickets: number,
): boolean => {
  const own = messages.filter((m) => m.role === 'analyst' && m.authorName === analystName);
  return openTickets > 0 && own.length > 0 && own.every((m) => savedReplies[m.id] === undefined);
};

/** Who is looking at the queue (the "For you" and "Mine" filters depend on it). */
export interface Viewer {
  readonly id: string;
  readonly group: SupportGroup | null;
}

export function matchesFilter(item: QueueItem, filter: QueueFilter, viewer: Viewer): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'for_you':
      return item.status === 'waiting_analyst' && (viewer.group === null || item.handoff?.group === viewer.group);
    case 'with_agent':
      return item.status === 'agent';
    case 'mine':
      return item.status === 'with_analyst' && item.assignedAnalystId === viewer.id;
  }
}

export type BadgeTone = 'danger' | 'warning' | 'violet' | 'primary' | 'success' | 'muted';

export interface QueueBadge {
  readonly label: string;
  readonly tone: BadgeTone;
}

const pct = (n: number) => `${Math.round(n * 100)}%`;

/** Status label of a conversation in the queue, from the viewer's point of view. */
export function queueBadge(item: QueueItem, viewer: Viewer): QueueBadge {
  switch (item.status) {
    case 'waiting_analyst': {
      const h = item.handoff;
      if (h?.reason === 'low_confidence') {
        return {
          label:
            h.confidence !== null ? `Agent asked for help · confidence ${pct(h.confidence)}` : 'Agent asked for help',
          tone: 'warning',
        };
      }
      if (h?.reason === 'critical') return { label: 'Transferred · critical case', tone: 'danger' };
      if (h?.reason === 'security') return { label: 'Transferred · security incident', tone: 'danger' };
      if (h?.reason === 'overdue') return { label: 'Transferred · overdue ticket', tone: 'violet' };
      return { label: 'Transferred', tone: 'violet' };
    }
    case 'with_analyst':
      return item.assignedAnalystId === viewer.id
        ? { label: 'With you', tone: 'primary' }
        : { label: `With ${item.assignedAnalystName ?? 'another analyst'}`, tone: 'muted' };
    case 'agent':
      return item.handoff
        ? { label: 'With agent · handed back', tone: 'success' }
        : { label: 'With agent', tone: 'success' };
    case 'closed':
      if (item.closedBy === 'analyst') {
        return { label: `Closed by ${item.assignedAnalystName ?? 'analyst'}`, tone: 'muted' };
      }
      return item.handoff
        ? { label: 'Closed by the employee', tone: 'muted' }
        : { label: 'Solved by the agent', tone: 'success' };
  }
}

export const handoffReasonLabel = (item: QueueItem): string | null =>
  item.handoff ? HANDOFF_REASON_LABELS[item.handoff.reason] : null;

/**
 * Queue order: those waiting for an analyst come first (critical cases and security incidents before the rest, then the
 * shortest deadline); then the ones being handled, with the agent and, last, the closed ones.
 */
export function compareQueueItems(a: QueueItem, b: QueueItem): number {
  const rank = (i: QueueItem) =>
    i.status === 'waiting_analyst'
      ? i.handoff && isUrgentHandoff(i.handoff.reason)
        ? 0
        : 1
      : i.status === 'with_analyst'
        ? 2
        : i.status === 'agent'
          ? 3
          : 4;
  const byRank = rank(a) - rank(b);
  if (byRank !== 0) return byRank;
  if (a.status === 'waiting_analyst' && a.handoff && b.handoff) return a.handoff.dueAt.localeCompare(b.handoff.dueAt);
  if (a.status === 'closed') return (b.closedAt ?? '').localeCompare(a.closedAt ?? '');
  return b.lastMessageAt.localeCompare(a.lastMessageAt);
}

/** Can the analyst take this action now? (The state machine on the server has the final say.) */
export function allowedActions(item: QueueItem, viewer: Viewer): Record<ConsoleAction | 'reply', boolean> {
  const mine = item.status === 'with_analyst' && item.assignedAnalystId === viewer.id;
  const free = item.status === 'agent' || item.status === 'waiting_analyst';
  return {
    assume: free,
    return: item.status === 'waiting_analyst' || mine,
    close: free || mine,
    reply: mine,
  };
}
