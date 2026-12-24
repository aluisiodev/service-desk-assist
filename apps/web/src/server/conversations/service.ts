import {
  analystCanWrite,
  employeeCanSend,
  handoffDueAt,
  handoffTargetLabel,
  MAX_EMPLOYEE_MESSAGES_PER_SESSION,
  nextRoute,
  PRIORITY_LABELS,
  transition,
  ticketNumber,
  type ConversationAction,
  type TicketView,
  type TransitionErrorCode,
} from '@sda/domain';
import { ServiceDeskError, type ActorTicketDesk } from '@sda/ticket-desk';
import { z } from 'zod';
import type {
  AgentTrace,
  ChatActionResult,
  ChatMessage,
  ChatSnapshot,
  ConversationView,
  DraftView,
  MessageBlock,
} from '../../lib/chat';
import { formatDue, formatTime } from '../../lib/format';
import { company } from '../company';
import { toTicketSummary } from '../agent/ticket-summary';
import type { AgentEmitter, AgentReply, AgentResponder, HandoffRequest, ServiceDeskAccess } from '../agent/types';
import type { SessionUser } from '../auth/sessions';
import { logger, withLogFields, type Logger } from '../log';
import type { Draft } from '../drafts/repository';
import type { DraftService } from '../drafts/service';
import { isApproval, isCancellation } from '../drafts/text-replies';
import { withoutSecrets } from '../privacy/secrets';
import type { Conversation, ConversationChanges, ConversationRepository } from './repository';

export type ConversationErrorCode =
  | 'not_found'
  | 'forbidden'
  | 'closed'
  | 'conflict'
  | 'draft_not_pending'
  | 'service_desk_unavailable'
  | TransitionErrorCode;

/** Conversation rule error, with an HTTP status for the routes. */
export class ConversationError extends Error {
  constructor(
    readonly code: ConversationErrorCode,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ConversationError';
  }
}

export interface ConversationServiceDeps {
  readonly repo: ConversationRepository;
  readonly responder: AgentResponder;
  readonly serviceDesk: ServiceDeskAccess;
  readonly drafts: DraftService;
  readonly clock?: () => Date;
  readonly log?: Logger;
}

/** Progress events of a message (for streaming in the route). */
export type SendEvent = { readonly type: 'message'; readonly message: ChatMessage } | Parameters<AgentEmitter>[0];

const AGENT_NAME = 'Service-desk assist';
const RULES_ENGINE = 'service desk rules (no AI)';
const HISTORY_LIMIT = 16;
const MAX_ESCALATION_ATTEMPTS = 3;
/** After this, a confirmation still running is considered abandoned (longer than all the retries together). */
const CONFIRMATION_LEASE_MS = 3 * 60_000;
/** An older confirmation is only finished if the employee presses Confirm again. */
const RESUME_WINDOW_MS = 24 * 60 * 60_000;

/**
 * Orchestrates the chat: stores messages, respects the conversation state (the agent stays
 * silent while an analyst has it), applies the message limit, performs handoffs and turns
 * confirmed drafts into tickets. It does not know whether the AI or basic mode is the
 * one replying.
 */
export class ConversationService {
  private readonly repo: ConversationRepository;
  private readonly responder: AgentResponder;
  private readonly serviceDesk: ServiceDeskAccess;
  private readonly drafts: DraftService;
  private readonly clock: () => Date;
  private readonly log: Logger;

  constructor(deps: ConversationServiceDeps) {
    this.repo = deps.repo;
    this.responder = deps.responder;
    this.serviceDesk = deps.serviceDesk;
    this.drafts = deps.drafts;
    this.clock = deps.clock ?? (() => new Date());
    this.log = deps.log ?? logger('conversations');
  }

  toView(c: Conversation): ConversationView {
    return {
      id: c.id,
      status: c.status,
      employeeMessageCount: c.employeeMessageCount,
      messageLimit: MAX_EMPLOYEE_MESSAGES_PER_SESSION,
      assignedAnalystName: c.assignedAnalystName,
      handoffReason: c.handoffReason,
      createdAt: c.createdAt,
    };
  }

  // ─── Employee ──────────────────────────────────────────────────────────────

  /** The employee's open conversation; creates one if there is none ("pick up where I left off"). */
  async getOrStart(user: SessionUser): Promise<Conversation> {
    const active = await this.repo.findActiveByEmployee(user.employeeId);
    if (active) return active;
    return this.repo.createIfNoneActive(
      { id: user.employeeId, name: user.name, email: user.email, department: user.department },
      this.clock(),
    );
  }

  /**
   * The employee's current conversation. With `conversationId` (the chat open in the browser),
   * returns that conversation even if it was closed, so they see the closing notice instead of
   * the screen switching to an empty conversation by itself.
   */
  async snapshotFor(user: SessionUser, afterSeq = 0, conversationId?: string): Promise<ChatSnapshot> {
    const requested = conversationId ? await this.repo.findById(conversationId) : null;
    const conversation =
      requested && requested.employeeId === user.employeeId ? requested : await this.getOrStart(user);
    return {
      conversation: this.toView(conversation),
      messages: await this.repo.listMessages(conversation.id, afterSeq),
    };
  }

  /** Closes the current conversation (if any) and starts another, resetting the message limit. */
  async startNew(user: SessionUser): Promise<ChatSnapshot> {
    const active = await this.repo.findActiveByEmployee(user.employeeId);
    if (active) await this.applyAction(active, { type: 'close', by: 'employee' }, 'You closed this conversation.');
    return this.snapshotFor(user);
  }

  /**
   * Receives a message from the employee. If the conversation is with the agent, generates the
   * reply (emitting progress); if it is with (or waiting for) an analyst, only stores the message.
   * Returns the new or changed messages, in order.
   */
  async sendEmployeeMessage(
    user: SessionUser,
    text: string,
    onEvent?: (e: SendEvent) => void,
  ): Promise<ChatActionResult> {
    const conversation = await this.getOrStart(user);
    return withLogFields({ conversation: conversation.id }, () => this.receive(user, conversation, text, onEvent));
  }

  private async receive(
    user: SessionUser,
    start: Conversation,
    rawText: string,
    onEvent?: (e: SendEvent) => void,
  ): Promise<ChatActionResult> {
    let conversation = start;
    // Before it is stored: from here on, nobody sees a password the employee pasted.
    const text = withoutSecrets(rawText);
    if (!employeeCanSend(conversation.status).ok) {
      throw new ConversationError('closed', 'This conversation has been closed.', 409);
    }
    const route = nextRoute(conversation.status, conversation.employeeMessageCount);

    const out: ChatMessage[] = [];
    const employeeMessage = await this.repo.appendMessage(
      conversation.id,
      {
        role: 'employee',
        authorId: user.employeeId,
        authorName: user.name,
        text,
        countsTowardLimit: route === 'agent',
      },
      this.clock(),
    );
    out.push(employeeMessage);
    onEvent?.({ type: 'message', message: employeeMessage });

    // The assistant limit is used up: instead of blocking the chat, an analyst continues.
    if (route === 'limit_handoff') {
      out.push(
        await this.appendSystem(
          conversation.id,
          `You have used all ${MAX_EMPLOYEE_MESSAGES_PER_SESSION} assistant messages in this session. I called an analyst to continue with you.`,
        ),
      );
      const result = await this.handoff(conversation, {
        reason: 'message_limit',
        group: 'N1',
        summary: `${user.name} reached the limit of ${MAX_EMPLOYEE_MESSAGES_PER_SESSION} assistant messages in this session. Last message: "${text}"`,
      });
      out.push(...result.messages);
      return { conversation: this.toView(await this.mustFind(conversation.id)), messages: out };
    }

    if (route === 'agent') {
      const pending = await this.drafts.drafts.findPending(conversation.id);

      if (pending && isApproval(text) && (await this.isLastReply(conversation.id, pending))) {
        // Confirmation by text ("yes, go ahead"): no AI, the rule is unambiguous.
        out.push(...(await this.settleDraft(user, conversation, pending, 'confirm')));
      } else if (pending && isCancellation(text)) {
        out.push(...(await this.settleDraft(user, conversation, pending, 'cancel')));
      } else {
        const history = await this.repo.listRecentMessages(conversation.id, HISTORY_LIMIT);
        const reply = await this.safeRespond(
          {
            conversation,
            user,
            history,
            text,
            messageId: employeeMessage.id,
            now: this.clock(),
            pendingDraft: pending?.view ?? null,
          },
          onEvent,
        );
        out.push(...(await this.publishReply(conversation.id, reply, pending)));
      }
    }

    conversation = await this.mustFind(conversation.id);
    // Warns once, when the last assistant message has just been used.
    if (
      route === 'agent' &&
      conversation.status === 'agent' &&
      conversation.employeeMessageCount === MAX_EMPLOYEE_MESSAGES_PER_SESSION
    ) {
      out.push(
        await this.appendSystem(
          conversation.id,
          `You have used all ${MAX_EMPLOYEE_MESSAGES_PER_SESSION} assistant messages in this session. Your next message goes to an analyst (or start a new conversation).`,
        ),
      );
    }
    return { conversation: this.toView(conversation), messages: out };
  }

  /**
   * Publishes what the assistant generated. Generating takes seconds, and meanwhile an analyst
   * may have taken (or closed) the conversation: from then on the assistant stays silent. Its
   * reply is dropped, together with a draft the employee never saw.
   */
  private async publishReply(
    conversationId: string,
    reply: AgentReply,
    previousDraft: Draft | null,
  ): Promise<ChatMessage[]> {
    const out: ChatMessage[] = [];
    for (const m of reply.messages) {
      const saved = await this.repo.appendAgentReply(
        conversationId,
        { role: 'agent', authorId: null, authorName: AGENT_NAME, text: m.text, blocks: m.blocks ?? [], trace: m.trace },
        this.clock(),
      );
      const draftIds = (m.blocks ?? []).flatMap((b) => (b.type === 'ticket_draft' ? [b.draft.id] : []));
      if (!saved) {
        this.log.info('reply dropped: the conversation left the assistant meanwhile');
        for (const id of draftIds) await this.drafts.discard(id, previousDraft?.view ?? null, this.clock());
        return out;
      }
      for (const id of draftIds) await this.drafts.drafts.attachMessage(id, saved.id);
      out.push(saved);
    }
    if (reply.handoff) {
      try {
        out.push(...(await this.handoff(await this.mustFind(conversationId), reply.handoff)).messages);
      } catch (err) {
        // An analyst arrived between the reply and the handoff: there is nobody left to call.
        if (!(err instanceof ConversationError) || (await this.mustFind(conversationId)).status === 'agent') throw err;
      }
    }
    return out;
  }

  /** "Confirm" button of the draft card. */
  async confirmDraft(user: SessionUser, draftId: string): Promise<ChatActionResult> {
    return this.draftAction(user, draftId, 'confirm');
  }

  /** "Cancel" button of the draft card. */
  async cancelDraft(user: SessionUser, draftId: string): Promise<ChatActionResult> {
    return this.draftAction(user, draftId, 'cancel');
  }

  /** Hands off to an analyst: changes the state, posts a notice and transfers the related ticket. */
  async handoff(
    conversation: Conversation,
    request: HandoffRequest,
  ): Promise<{ conversation: Conversation; messages: ChatMessage[] }> {
    const now = this.clock();
    const updated = await this.applyAction(
      conversation,
      { type: 'transfer', reason: request.reason, summary: request.summary },
      null,
      {
        handoffReason: request.reason,
        handoffSummary: request.summary,
        handoffGroup: request.group,
        handoffConfidence: request.confidence ?? null,
        handoffTicketId: request.ticketId ?? null,
        handoffAt: now.toISOString(),
      },
    );

    if (request.ticketId) {
      try {
        await this.serviceDesk.forActor(conversation.employeeId).transferTicket(
          request.ticketId,
          { group: request.group, summary: request.summary },
          // The version changes on every transfer, so a later one of the same ticket is not taken for a repeat.
          `handoff-${conversation.id}-${updated.version}`,
        );
      } catch (err) {
        // The conversation is already in the queue; the analyst can transfer the ticket later.
        this.log.warn('could not transfer the ticket', { ticket: request.ticketId }, err);
      }
    }

    const due = handoffDueAt(request.reason, now, company().policy);
    const messages = [
      await this.repo.appendMessage(
        conversation.id,
        {
          role: 'system',
          authorId: null,
          authorName: null,
          text: `Transferred to ${request.group} support · ${formatTime(now.toISOString())}. An analyst will talk to you within ${handoffTargetLabel(request.reason, company().policy)} (by ${formatDue(due, now)}).`,
        },
        now,
      ),
    ];
    return { conversation: updated, messages };
  }

  // ─── Analyst ───────────────────────────────────────────────────────────────

  async assume(analyst: SessionUser, conversationId: string): Promise<Conversation> {
    const c = await this.mustFind(conversationId);
    return this.applyAction(
      c,
      { type: 'assume', analystId: analyst.employeeId },
      `${analyst.name} took over · agent paused · ${formatTime(this.clock().toISOString())}`,
      { assignedAnalystName: analyst.name },
    );
  }

  async returnToAgent(analyst: SessionUser, conversationId: string): Promise<Conversation> {
    const c = await this.mustFind(conversationId);
    return this.applyAction(
      c,
      { type: 'return_to_agent', analystId: analyst.employeeId },
      `${analyst.name} handed the conversation back to Service-desk assist · ${formatTime(this.clock().toISOString())}`,
      { assignedAnalystName: null },
    );
  }

  async closeByAnalyst(analyst: SessionUser, conversationId: string): Promise<Conversation> {
    const c = await this.mustFind(conversationId);
    return this.applyAction(
      c,
      { type: 'close', by: 'analyst', analystId: analyst.employeeId },
      `Conversation closed by ${analyst.name} · ${formatTime(this.clock().toISOString())}`,
      // Whoever closed it is recorded, even without having taken it (e.g. conversation with the agent).
      { assignedAnalystName: c.assignedAnalystName ?? analyst.name },
    );
  }

  async sendAnalystMessage(analyst: SessionUser, conversationId: string, text: string): Promise<ChatMessage> {
    const c = await this.mustFind(conversationId);
    if (!analystCanWrite(c, analyst.employeeId)) {
      throw new ConversationError('not_assigned', 'Take the conversation to reply.', 409);
    }
    return this.repo.appendMessage(
      c.id,
      { role: 'analyst', authorId: analyst.employeeId, authorName: analyst.name, text },
      this.clock(),
    );
  }

  // ─── Drafts ────────────────────────────────────────────────────────────────

  private async draftAction(
    user: SessionUser,
    draftId: string,
    action: 'confirm' | 'cancel',
  ): Promise<ChatActionResult> {
    const draft = await this.drafts.drafts.findById(draftId);
    // Someone else's draft: "not found", as in the service desk.
    if (!draft || draft.employeeId !== user.employeeId) {
      throw new ConversationError('not_found', 'Draft not found.', 404);
    }
    const conversation = await this.mustFind(draft.conversationId);
    if (conversation.status === 'closed')
      throw new ConversationError('closed', 'This conversation has been closed.', 409);
    const messages = await withLogFields({ conversation: conversation.id }, () =>
      this.settleDraft(user, conversation, draft, action),
    );
    return { conversation: this.toView(await this.mustFind(conversation.id)), messages };
  }

  /** Confirms or cancels a draft. */
  private async settleDraft(
    user: SessionUser,
    conversation: Conversation,
    draft: Draft,
    action: 'confirm' | 'cancel',
  ): Promise<ChatMessage[]> {
    const now = this.clock();
    const { id, status } = draft.view;
    if (action === 'confirm') {
      // Locks the draft before calling the service desk (avoids a double confirmation).
      const locked =
        status === 'pending'
          ? await this.drafts.drafts.settle(id, 'confirmed', null, now)
          : await this.drafts.drafts.takeOver(id, new Date(now.getTime() - CONFIRMATION_LEASE_MS), now);
      if (locked) return this.finishConfirmation({ ...draft, employeeId: user.employeeId });
      const saving = (await this.drafts.drafts.findById(id))?.view;
      throw new ConversationError(
        'draft_not_pending',
        saving?.status === 'confirmed' && !saving.ticketId
          ? 'This draft is being saved. If nothing shows up in a few minutes, press Confirm again.'
          : 'This draft is no longer waiting for confirmation.',
        409,
      );
    }

    if (status !== 'pending' || !(await this.drafts.drafts.settle(id, 'cancelled', null, now))) {
      throw new ConversationError('draft_not_pending', 'This draft is no longer waiting for confirmation.', 409);
    }
    const card = await this.drafts.refreshBlock(this.drafts.withStatus(draft, 'cancelled', null));
    return [
      ...(card ? [card] : []),
      await this.appendAgent(
        conversation.id,
        'All right, I canceled the draft. If you need anything, just tell me what is going on.',
        [],
        this.rulesTrace('cancel_draft', `The employee canceled draft ${id}.`, [{ label: `canceled draft ${id}` }]),
      ),
    ];
  }

  /**
   * Finishes the confirmations that were cut short because the process stopped between the
   * employee's Confirm and the reply. They already said yes, so nobody has to ask again.
   */
  async resumeConfirmations(): Promise<number> {
    const now = this.clock();
    const until = new Date(now.getTime() - CONFIRMATION_LEASE_MS);
    let resumed = 0;
    for (const draft of await this.drafts.drafts.findUnfinished(new Date(now.getTime() - RESUME_WINDOW_MS), until)) {
      if (!(await this.drafts.drafts.takeOver(draft.view.id, until, now))) continue;
      try {
        await withLogFields({ conversation: draft.conversationId }, () => this.finishConfirmation(draft));
        resumed++;
        this.log.info('finished an interrupted confirmation', {
          conversation: draft.conversationId,
          draft: draft.view.id,
        });
      } catch (err) {
        // The draft is waiting again and the conversation says why.
        this.log.warn(
          'could not finish a confirmation',
          { conversation: draft.conversationId, draft: draft.view.id },
          err,
        );
      }
    }
    return resumed;
  }

  /**
   * Saves a locked draft and tells the employee. The code (not the AI) writes to the service desk,
   * and every step can be repeated: the ticket has the conversation and the draft number as its
   * idempotency key, the message has a fixed id, and the draft is only complete at the end. So a
   * double click, a retry after an outage or a process that stopped halfway never creates two tickets.
   */
  private async finishConfirmation(draft: Draft): Promise<ChatMessage[]> {
    const { conversationId } = draft;
    const now = this.clock();
    const out: ChatMessage[] = [];
    let ticket: TicketView;
    try {
      ticket = await this.writeDraft(draft);
    } catch (err) {
      return [await this.confirmationFailed(draft, err)];
    }

    const card = await this.drafts.refreshBlock(this.drafts.withStatus(draft, 'confirmed', ticket.id));
    if (card) out.push(card);

    const due = ticket.sla.dueAt ? ` An analyst will reply by ${formatDue(new Date(ticket.sla.dueAt), now)}.` : '';
    const text =
      draft.view.kind === 'create'
        ? `Done: I opened ${ticketNumber(ticket.id)} with ${PRIORITY_LABELS[ticket.priority].toLowerCase()} priority.${due}`
        : draft.view.kind === 'comment'
          ? `Done, I added the information to ${ticketNumber(ticket.id)}. The analyst will see it in the ticket history.`
          : `Done, I reopened ${ticketNumber(ticket.id)}.${due}`;
    const verb = draft.view.kind === 'create' ? 'created' : draft.view.kind === 'comment' ? 'updated' : 'reopened';
    out.push(
      await this.appendAgent(
        conversationId,
        text,
        [{ type: 'ticket_card', ticket: toTicketSummary(ticket) }],
        this.rulesTrace('confirm_draft', `The employee confirmed draft ${draft.view.id}.`, [
          { label: `${verb} ${ticketNumber(ticket.id)}`, detail: `Draft ${draft.view.id} confirmed.` },
        ]),
        `confirmed-${conversationId}-${draft.view.id}`,
      ),
    );

    // Rule: a critical case goes straight to an analyst.
    if (draft.view.kind === 'create' && ticket.priority === 'critical') {
      out.push(...(await this.escalateCritical(conversationId, ticket)));
    }
    await this.drafts.drafts.complete(draft.view.id, ticket.id);
    return out;
  }

  private async writeDraft(draft: Draft): Promise<TicketView> {
    const { view } = draft;
    const sd = this.serviceDesk.forActor(draft.employeeId);
    // The draft number restarts if the app database is emptied; the conversation id never repeats.
    const key = `draft-${draft.conversationId}-${view.id}`;
    if (view.kind !== 'create') {
      const { ticketId, text } = view.data;
      return view.kind === 'comment'
        ? sd.addComment(ticketId, { body: text }, key)
        : sd.reopenTicket(ticketId, { reason: text }, key);
    }
    const d = view.data;
    return sd.createTicket(
      {
        type: d.type,
        category: d.category,
        title: d.title,
        description: d.description,
        priority: d.priority,
        priorityReason: d.priorityReason,
        impact: d.impact,
        source: 'agent',
        // Checked again: a similar ticket may have been opened since the draft was prepared.
        confirmedNotDuplicate: d.notDuplicate ?? false,
      },
      key,
    );
  }

  /**
   * The draft goes back to waiting, and the conversation keeps a record of the failure (one per
   * draft) for the analyst. A similar open ticket is not a failure: the employee decides.
   */
  private async confirmationFailed(draft: Draft, err: unknown): Promise<ChatMessage> {
    const now = this.clock();
    const { conversationId, view } = draft;
    await this.drafts.drafts.reopen(view.id, now);
    if (!(err instanceof ServiceDeskError)) throw err;
    if (err.code === 'possible_duplicate' && view.kind === 'create') {
      return this.askAboutDuplicate(conversationId, this.serviceDesk.forActor(draft.employeeId), view, err);
    }

    const down = err.kind === 'unavailable';
    const closed = (await this.mustFind(conversationId)).status === 'closed';
    const why = down
      ? `The ticket system did not answer when draft ${view.id} was confirmed · ${formatTime(now.toISOString())}.`
      : `Draft ${view.id} could not be saved · ${formatTime(now.toISOString())}. ${err.message}`;
    const next = closed
      ? ' Start a new conversation to try again.'
      : down
        ? ' The draft is still here: press Confirm again shortly. It is never saved twice.'
        : '';
    await this.appendSystem(conversationId, why + next, `failed-${conversationId}-${view.id}`);

    if (down) {
      throw new ConversationError(
        'service_desk_unavailable',
        'The ticket system is down right now. Your draft is still saved: try confirming it again shortly.',
        503,
      );
    }
    throw err.kind === 'conflict' ? new ConversationError('conflict', err.message, 409) : err;
  }

  /**
   * A "yes" only answers the draft if the draft was the last thing said to the employee.
   * After any other reply, it answers that reply.
   */
  private async isLastReply(conversationId: string, draft: Draft): Promise<boolean> {
    return draft.messageId !== null && draft.messageId === (await this.repo.lastReplyId(conversationId));
  }

  /**
   * A similar ticket is already open: shows it and leaves the draft waiting. Pressing Confirm
   * again, now knowing about that ticket, means that the problem is a different one.
   */
  private async askAboutDuplicate(
    conversationId: string,
    sd: ActorTicketDesk,
    draft: Extract<DraftView, { kind: 'create' }>,
    err: ServiceDeskError,
  ): Promise<ChatMessage> {
    await this.drafts.drafts.updateData(draft.id, { ...draft.data, notDuplicate: true });
    const { ticketId } = z.object({ ticketId: z.string() }).partial().catch({}).parse(err.details);
    const existing = ticketId ? await sd.getTicket(ticketId).catch(() => null) : null;
    return this.appendAgent(
      conversationId,
      `I did not create it yet: ${ticketId ? ticketNumber(ticketId) : 'another ticket'} is already open and looks like the same problem. If yours is different, press Confirm on draft ${draft.id} again. If it is the same, cancel the draft.`,
      [
        ...(existing ? [{ type: 'ticket_card' as const, ticket: toTicketSummary(existing) }] : []),
        { type: 'quick_replies', options: [{ label: 'Cancel the draft' }] },
      ],
      {
        ...this.rulesTrace('possible_duplicate', `The employee confirmed draft ${draft.id}.`, [
          { label: 'found a similar ticket', ...(ticketId ? { detail: ticketNumber(ticketId) } : {}) },
        ]),
        reasoning: 'No duplicates: a similar ticket was opened after the draft was prepared.',
      },
    );
  }

  /**
   * Sends a critical ticket that was just created to N2, whoever has the conversation:
   * - the assistant: the usual handoff;
   * - the queue: the conversation moves to N2 as critical, keeping the first summary;
   * - an analyst: they keep the conversation and only the ticket goes to N2.
   * The ticket already exists, so a change made by an analyst meanwhile is never an error for
   * the employee: the state is read again.
   */
  private async escalateCritical(conversationId: string, ticket: TicketView): Promise<ChatMessage[]> {
    const request = {
      reason: 'critical',
      group: 'N2',
      ticketId: ticket.id,
      confidence: 1,
      summary: `Critical ticket ${ticketNumber(ticket.id)}: ${ticket.title}. ${ticket.description}`,
    } as const;

    for (let attempt = 1; attempt <= MAX_ESCALATION_ATTEMPTS; attempt++) {
      const current = await this.mustFind(conversationId);
      if (current.status === 'agent') {
        try {
          return (await this.handoff(current, request)).messages;
        } catch (err) {
          if (err instanceof ConversationError) continue;
          throw err;
        }
      }
      if (current.status !== 'waiting_analyst') break;
      const now = this.clock();
      const moved = await this.repo.update(
        current,
        {
          handoffReason: request.reason,
          handoffSummary: [request.summary, current.handoffSummary].filter(Boolean).join('\n\nBefore that: '),
          handoffGroup: request.group,
          handoffConfidence: request.confidence,
          handoffTicketId: ticket.id,
          handoffAt: now.toISOString(),
        },
        now,
      );
      if (moved) break;
    }

    let text = `${ticketNumber(ticket.id)} is critical, so I sent it to N2 support.`;
    try {
      await this.serviceDesk
        .forActor((await this.mustFind(conversationId)).employeeId)
        .transferTicket(
          ticket.id,
          { group: request.group, summary: request.summary },
          `critical-${conversationId}-${ticket.id}`,
        );
    } catch (err) {
      this.log.warn('could not transfer the ticket', { ticket: ticket.id }, err);
      text = `${ticketNumber(ticket.id)} is critical, but I could not send it to N2 support. The analyst needs to transfer it.`;
    }
    return [await this.appendSystem(conversationId, text)];
  }

  private rulesTrace(intent: string, understood: string, steps: AgentTrace['steps']): AgentTrace {
    return {
      engine: RULES_ENGINE,
      intent,
      understood,
      confidence: 1,
      reasoning: 'Explicit action by the employee: the code only writes to the service desk after confirmation.',
      steps,
    };
  }

  // ─── Internals ─────────────────────────────────────────────────────────────

  /** With an `id`, sending the same message again keeps the first one. */
  private appendAgent(
    conversationId: string,
    text: string,
    blocks: readonly MessageBlock[],
    trace: AgentTrace,
    id?: string,
  ) {
    return this.repo.appendMessage(
      conversationId,
      { ...(id ? { id } : {}), role: 'agent', authorId: null, authorName: AGENT_NAME, text, blocks, trace },
      this.clock(),
    );
  }

  private appendSystem(conversationId: string, text: string, id?: string) {
    return this.repo.appendMessage(
      conversationId,
      { ...(id ? { id } : {}), role: 'system', authorId: null, authorName: null, text },
      this.clock(),
    );
  }

  private async mustFind(id: string): Promise<Conversation> {
    const c = await this.repo.findById(id);
    if (!c) throw new ConversationError('not_found', 'Conversation not found.', 404);
    return c;
  }

  /** Validates the action in the state machine and saves it with concurrency control. */
  private async applyAction(
    c: Conversation,
    action: ConversationAction,
    systemNote: string | null,
    extra: ConversationChanges = {},
  ): Promise<Conversation> {
    const result = transition(c, action);
    if (!result.ok) throw new ConversationError(result.code, result.message, 409);
    const now = this.clock();
    const changes: ConversationChanges = {
      ...extra,
      status: result.next.status,
      assignedAnalystId: result.next.assignedAnalystId,
      ...(result.next.status === 'closed' && action.type === 'close'
        ? { closedBy: action.by, closedAt: now.toISOString() }
        : {}),
    };
    const updated = await this.repo.update(c, changes, now);
    if (!updated) {
      throw new ConversationError(
        'conflict',
        'The conversation changed while you were acting. Refresh and try again.',
        409,
      );
    }
    if (systemNote) {
      await this.repo.appendMessage(c.id, { role: 'system', authorId: null, authorName: null, text: systemNote }, now);
    }
    return updated;
  }

  /** The responder never takes the chat down: a failure becomes an honest reply with the analyst option. */
  private async safeRespond(ctx: Parameters<AgentResponder['respond']>[0], emit?: AgentEmitter) {
    const started = Date.now();
    try {
      const reply = await this.responder.respond(ctx, emit);
      const trace = reply.messages.at(-1)?.trace;
      this.log.info('replied', {
        by: trace?.engine,
        intent: trace?.intent,
        confidence: trace?.confidence,
        handoff: reply.handoff?.reason,
        ms: Date.now() - started,
        tokens: trace?.tokens,
      });
      return reply;
    } catch (err) {
      this.log.error('failed to generate a reply', {}, err);
      const trace: AgentTrace = {
        engine: this.responder.name,
        intent: 'error',
        confidence: 0,
        reasoning: 'Unexpected failure while generating the reply; nothing was changed.',
        steps: [
          { label: 'failed to reply', detail: err instanceof Error ? err.message : String(err), status: 'error' },
        ],
        durationMs: Date.now() - started,
      };
      return {
        messages: [
          {
            text: 'I had a problem replying just now. Can you try again? If you prefer, I can call an analyst.',
            blocks: [{ type: 'quick_replies' as const, options: [{ label: 'Talk to an analyst' }] }],
            trace,
          },
        ],
      };
    }
  }
}
