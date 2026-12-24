import {
  analystCanWrite,
  handoffDueAt,
  isOpenStatus,
  MAX_EMPLOYEE_MESSAGES_PER_SESSION,
  REOPEN_WINDOW_DAYS,
  ticketNumber,
  type TicketView,
} from '@sda/domain';
import { ServiceDeskError, type ActorTicketDesk, type TicketDesk } from '@sda/ticket-desk';
import {
  compareQueueItems,
  type AnalystReply,
  type ConsoleAction,
  type ConsoleSnapshot,
  type EmployeeTickets,
  type Queue,
  type QueueItem,
  type ResolveTicketRequest,
  type SavedReply,
} from '../../lib/console';
import type { ChatMessage } from '../../lib/chat';
import { formatTime } from '../../lib/format';
import { toTicketSummary } from '../agent/ticket-summary';
import { company } from '../company';
import type { SessionUser } from '../auth/sessions';
import { replyOperation, type Conversation, type ConversationRepository } from '../conversations/repository';
import { ConversationError } from '../conversations/errors';
import type { ConversationService } from '../conversations/service';
import { logger, type Logger } from '../log';

export interface ConsoleServiceDeps {
  readonly repo: ConversationRepository;
  readonly conversations: ConversationService;
  /** The ticket desk itself, not the assistant's access: the queries are made by the analyst. */
  readonly serviceDesk: TicketDesk;
  readonly clock?: () => Date;
  readonly log?: Logger;
}

/** Conversations closed up to 24 h ago stay in the queue ("All"), for reference. */
const CLOSED_WINDOW_MS = 24 * 60 * 60_000;
const MAX_TICKETS = 12;

/**
 * Analyst console: queue, conversation with the record of the agent's decisions, the
 * employee's tickets and the actions (take, reply, resolve a ticket, hand back, close). The state rules
 * stay in ConversationService and in the domain state machine.
 */
export class ConsoleService {
  private readonly repo: ConversationRepository;
  private readonly conversations: ConversationService;
  private readonly serviceDesk: TicketDesk;
  private readonly clock: () => Date;
  private readonly log: Logger;

  constructor(deps: ConsoleServiceDeps) {
    this.repo = deps.repo;
    this.conversations = deps.conversations;
    this.serviceDesk = deps.serviceDesk;
    this.clock = deps.clock ?? (() => new Date());
    this.log = deps.log ?? logger('console');
  }

  async queue(): Promise<Queue> {
    const since = new Date(this.clock().getTime() - CLOSED_WINDOW_MS);
    const rows = await this.repo.listForConsole(since);
    return { items: rows.map(toQueueItem).sort(compareQueueItems) };
  }

  async snapshot(conversationId: string, afterSeq = 0): Promise<ConsoleSnapshot> {
    const conversation = await this.mustFind(conversationId);
    const [messages, savedReplies] = await Promise.all([
      this.repo.listMessages(conversation.id, afterSeq),
      this.repo.savedReplies(conversation.id),
    ]);
    return { conversation: toQueueItem(conversation), messages, savedReplies };
  }

  /** Tickets of the employee in the conversation (open first), as seen by the analyst. */
  async tickets(analyst: SessionUser, conversationId: string): Promise<EmployeeTickets> {
    const conversation = await this.mustFind(conversationId);
    const tickets = await this.serviceDesk
      .forActor(analyst.employeeId)
      .listTickets({ status: 'all', requesterId: conversation.employeeId });
    const sorted = [...tickets].sort(
      (a, b) =>
        Number(isOpenStatus(b.status)) - Number(isOpenStatus(a.status)) || b.updatedAt.localeCompare(a.updatedAt),
    );
    return { tickets: sorted.slice(0, MAX_TICKETS).map(toTicketSummary), canResolve: this.serviceDesk.canResolve };
  }

  async act(analyst: SessionUser, conversationId: string, action: ConsoleAction): Promise<ConsoleSnapshot> {
    if (action === 'assume') await this.conversations.assume(analyst, conversationId);
    else if (action === 'return') await this.conversations.returnToAgent(analyst, conversationId);
    else await this.conversations.closeByAnalyst(analyst, conversationId);
    return this.snapshot(conversationId);
  }

  /**
   * Sends the reply to the employee. With `ticketId`, the analyst chose to record it as an update
   * of that ticket: it is saved there in their name, which counts as a support reply for the
   * deadline. Without it, nothing reaches the ticket: "one moment" does not make it on time.
   * The employee comes first: if the ticket system fails, the reply was sent anyway and the
   * analyst is told that it may be missing from the ticket.
   */
  async reply(analyst: SessionUser, conversationId: string, text: string, ticketId?: string): Promise<AnalystReply> {
    const message = await this.conversations.sendAnalystMessage(analyst, conversationId, text);
    if (!ticketId) return { message, savedTo: null, ticketWarning: null };
    const { employeeId } = await this.mustFind(conversationId);
    try {
      return { message, savedTo: await this.saveToTicket(analyst, employeeId, message, ticketId), ticketWarning: null };
    } catch (err) {
      const fields = { conversation: conversationId, message: message.id, ticket: ticketId };
      this.log.warn('could not save a reply to the ticket', fields, err);
      const refused = err instanceof ServiceDeskError && (err.kind === 'conflict' || err.kind === 'not_found');
      const why = refused
        ? `it was not saved to ${ticketNumber(ticketId)}. ${err.message}`
        : `it may not be in ${ticketNumber(ticketId)}, because the ticket system did not answer. Check the ticket.`;
      return { message, savedTo: null, ticketWarning: `The employee got your reply, but ${why}` };
    }
  }

  /**
   * Saves to a ticket a reply that is only in the chat. It is the analyst's own text, so it does
   * not depend on still having the conversation: forgetting is often noticed after closing it.
   * The ticket gets it now, so the deadline counts from now and not from when the reply was sent.
   */
  async saveReply(
    analyst: SessionUser,
    conversationId: string,
    messageId: string,
    ticketId: string,
  ): Promise<SavedReply> {
    const { employeeId } = await this.mustFind(conversationId);
    const message = await this.repo.findOwnReply(conversationId, messageId, analyst.employeeId);
    if (!message) throw new ConversationError('not_found', 'You can only save your own replies to a ticket.', 404);
    const savedTo = (await this.repo.savedReplies(conversationId))[messageId];
    if (savedTo) return { ticketId: savedTo };
    try {
      return { ticketId: await this.saveToTicket(analyst, employeeId, message, ticketId) };
    } catch (err) {
      throw asConversationError(err);
    }
  }

  private async saveToTicket(analyst: SessionUser, employeeId: string, message: ChatMessage, ticketId: string) {
    const desk = this.serviceDesk.forActor(analyst.employeeId);
    const { id } = await ticketOf(employeeId, desk, ticketId);
    // One operation per reply and ticket: trying again after a failure never saves it twice.
    await desk.addComment(id, { body: message.text }, `${replyOperation(message.id)}-${id}`);
    return id;
  }

  /**
   * Marks a ticket of the employee as resolved and tells them in the conversation. As with the
   * reply, only the analyst who has the conversation can do it.
   */
  async resolveTicket(
    analyst: SessionUser,
    conversationId: string,
    ticketId: string,
    { note, requestId }: ResolveTicketRequest,
  ): Promise<ConsoleSnapshot> {
    const conversation = await this.mustFind(conversationId);
    if (!analystCanWrite(conversation, analyst.employeeId)) {
      throw new ConversationError('not_assigned', 'Take the conversation to resolve a ticket.', 409);
    }
    const desk = this.serviceDesk.forActor(analyst.employeeId);
    let ticket: TicketView;
    try {
      const { id } = await ticketOf(conversation.employeeId, desk, ticketId);
      ticket = await desk.resolveTicket(id, { note }, `resolve-${conversationId}-${id}-${requestId}`);
    } catch (err) {
      throw asConversationError(err);
    }

    const now = this.clock();
    const text = [
      `${analyst.name} marked ${ticketNumber(ticket.id)} as resolved · ${formatTime(now.toISOString())}.`,
      note ? `How it was solved: ${/[.!?]$/.test(note) ? note : `${note}.`}` : '',
      ticket.canReopen ? `If the problem comes back, tell us within ${REOPEN_WINDOW_DAYS} days to reopen it.` : '',
    ];
    await this.repo.appendMessage(
      conversationId,
      {
        // The same request sent twice is one resolution, so the employee gets one notice.
        id: `resolved-${conversationId}-${ticket.id}-${requestId}`,
        role: 'system',
        authorId: null,
        authorName: null,
        text: text.filter(Boolean).join(' '),
      },
      now,
    );
    return this.snapshot(conversationId);
  }

  private async mustFind(id: string): Promise<Conversation> {
    const c = await this.repo.findById(id);
    if (!c) throw new ConversationError('not_found', 'Conversation not found.', 404);
    return c;
  }
}

/** An analyst can open anyone's ticket, but in a conversation only the ones of that employee count. */
async function ticketOf(employeeId: string, desk: ActorTicketDesk, ticketId: string): Promise<TicketView> {
  const ticket = await desk.getTicket(ticketId);
  if (ticket.requesterId === employeeId) return ticket;
  throw new ServiceDeskError('not_found', `Ticket ${ticketNumber(ticketId)} does not belong to this employee.`, {
    code: 'not_found',
  });
}

/** What the ticket system refused is said to the analyst in its own words. */
function asConversationError(err: unknown): unknown {
  if (err instanceof ServiceDeskError && err.kind === 'conflict') {
    return new ConversationError('conflict', err.message, 409);
  }
  if (err instanceof ServiceDeskError && err.kind === 'not_found') {
    return new ConversationError('not_found', err.message, 404);
  }
  return err;
}

export function toQueueItem(c: Conversation): QueueItem {
  return {
    id: c.id,
    employee: { id: c.employeeId, name: c.employeeName, email: c.employeeEmail, department: c.employeeDepartment },
    status: c.status,
    assignedAnalystId: c.assignedAnalystId,
    assignedAnalystName: c.assignedAnalystName,
    handoff:
      c.handoffReason && c.handoffAt
        ? {
            reason: c.handoffReason,
            group: c.handoffGroup ?? 'N1',
            confidence: c.handoffConfidence,
            at: c.handoffAt,
            dueAt: handoffDueAt(c.handoffReason, new Date(c.handoffAt), company().policy).toISOString(),
            ticketId: c.handoffTicketId,
            summary: c.handoffSummary ?? '',
          }
        : null,
    closedBy: c.closedBy,
    closedAt: c.closedAt,
    lastMessageAt: c.lastMessageAt,
    preview: c.lastMessagePreview,
    employeeMessageCount: c.employeeMessageCount,
    messageLimit: MAX_EMPLOYEE_MESSAGES_PER_SESSION,
    createdAt: c.createdAt,
  };
}
