import {
  analystCanWrite,
  employeeCanSend,
  handoffDueAt,
  handoffTargetLabel,
  MAX_EMPLOYEE_MESSAGES_PER_SESSION,
  nextRoute,
  normalizeText,
  PRIORITY_LABELS,
  transition,
  type ConversationAction,
  type TicketView,
  type TransitionErrorCode,
} from '@sda/domain';
import { ServiceDeskError } from '@sda/service-desk-client';
import type {
  AgentTrace,
  ChatActionResult,
  ChatMessage,
  ChatSnapshot,
  ConversationView,
  MessageBlock,
} from '../../lib/chat';
import { toTicketSummary } from '../agent/ticket-summary';
import type { AgentEmitter, AgentResponder, HandoffRequest, ServiceDeskAccess } from '../agent/types';
import type { SessionUser } from '../auth/sessions';
import type { Draft } from '../drafts/repository';
import type { DraftService } from '../drafts/service';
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
  readonly log?: (message: string, extra?: unknown) => void;
}

/** Progress events of a message (for streaming in the route). */
export type SendEvent = { readonly type: 'message'; readonly message: ChatMessage } | Parameters<AgentEmitter>[0];

const AGENT_NAME = 'Service-desk assist';
const RULES_ENGINE = 'service desk rules (no AI)';
const HISTORY_LIMIT = 16;

/**
 * Short, unambiguous replies to a pending draft ("yes, go ahead", "cancel").
 * Only sentences made of these words count; anything else goes to the AI.
 */
const AFFIRM_START = new Set([
  'yes',
  'y',
  'yep',
  'yeah',
  'sure',
  'ok',
  'okay',
  'confirm',
  'confirmed',
  'correct',
  'perfect',
  'right',
  'great',
  'exactly',
  'go',
  'please',
]);
const AFFIRM_WORDS = new Set([
  ...AFFIRM_START,
  'open',
  'create',
  'send',
  'submit',
  'do',
  'it',
  'that',
  'thats',
  's',
  'is',
  'the',
  'ticket',
  'ahead',
  'all',
  'good',
  'looks',
  'you',
  'can',
  'thanks',
  'thank',
  'for',
  'me',
]);
const CANCEL_START = new Set(['cancel', 'nevermind', 'never', 'forget', 'discard', 'drop']);

function shortReply(normalized: string, start: Set<string>, words: Set<string>): boolean {
  const parts = normalized.split(' ').filter(Boolean);
  return (
    parts.length > 0 && parts.length <= 6 && start.has(parts[0]!) && parts.every((w) => words.has(w) || start.has(w))
  );
}
const isAffirmative = (n: string) => shortReply(n, AFFIRM_START, AFFIRM_WORDS);
const isCancel = (n: string) =>
  shortReply(
    n,
    CANCEL_START,
    new Set(['it', 'the', 'draft', 'that', 'this', 'mind', 'about', 'please', 'ticket', 'thanks']),
  );

const TZ = 'America/Sao_Paulo';
const hhmm = (d: Date): string =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TZ }).format(d);
const day = (d: Date): string =>
  new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: TZ }).format(d);
/** "13:43" if it is today; "28 Oct, 08:40" if it is another day. */
const whenRelativeTo = (d: Date, now: Date): string => (day(d) === day(now) ? hhmm(d) : `${day(d)}, ${hhmm(d)}`);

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
  private readonly log: (message: string, extra?: unknown) => void;

  constructor(deps: ConversationServiceDeps) {
    this.repo = deps.repo;
    this.responder = deps.responder;
    this.serviceDesk = deps.serviceDesk;
    this.drafts = deps.drafts;
    this.clock = deps.clock ?? (() => new Date());
    this.log = deps.log ?? ((m, e) => console.warn(`[conversations] ${m}`, e ?? ''));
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
    return this.repo.create(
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
    let conversation = await this.getOrStart(user);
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
      const normalized = normalizeText(text);

      if (pending && isAffirmative(normalized)) {
        // Confirmation by text ("yes, go ahead"): no AI, the rule is unambiguous.
        out.push(...(await this.settleDraft(user, conversation, pending, 'confirm')));
      } else if (pending && isCancel(normalized)) {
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
        for (const m of reply.messages) {
          const saved = await this.appendAgent(conversation.id, m.text, m.blocks ?? [], m.trace);
          for (const b of saved.blocks)
            if (b.type === 'ticket_draft') await this.drafts.drafts.attachMessage(b.draft.id, saved.id);
          out.push(saved);
        }
        if (reply.handoff) {
          const result = await this.handoff(await this.mustFind(conversation.id), reply.handoff);
          out.push(...result.messages);
        }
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
        this.log(`could not transfer ticket ${request.ticketId}`, err);
      }
    }

    const due = handoffDueAt(request.reason, now);
    const messages = [
      await this.repo.appendMessage(
        conversation.id,
        {
          role: 'system',
          authorId: null,
          authorName: null,
          text: `Transferred to ${request.group} support · ${hhmm(now)}. An analyst will talk to you within ${handoffTargetLabel(request.reason)} (by ${whenRelativeTo(due, now)}).`,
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
      `${analyst.name} took over · agent paused · ${hhmm(this.clock())}`,
      { assignedAnalystName: analyst.name },
    );
  }

  async returnToAgent(analyst: SessionUser, conversationId: string): Promise<Conversation> {
    const c = await this.mustFind(conversationId);
    return this.applyAction(
      c,
      { type: 'return_to_agent', analystId: analyst.employeeId },
      `${analyst.name} handed the conversation back to Service-desk assist · ${hhmm(this.clock())}`,
      { assignedAnalystName: null },
    );
  }

  async closeByAnalyst(analyst: SessionUser, conversationId: string): Promise<Conversation> {
    const c = await this.mustFind(conversationId);
    return this.applyAction(
      c,
      { type: 'close', by: 'analyst', analystId: analyst.employeeId },
      `Conversation closed by ${analyst.name} · ${hhmm(this.clock())}`,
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
    const messages = await this.settleDraft(user, conversation, draft, action);
    return { conversation: this.toView(await this.mustFind(conversation.id)), messages };
  }

  /**
   * Confirms or cancels a draft. On confirmation, the code (not the AI) writes to the
   * service desk, using the conversation and the draft number as the idempotency key: a double click or a
   * retry after an outage never creates two tickets.
   */
  private async settleDraft(
    user: SessionUser,
    conversation: Conversation,
    draft: Draft,
    action: 'confirm' | 'cancel',
  ): Promise<ChatMessage[]> {
    const now = this.clock();
    if (draft.view.status !== 'pending') {
      throw new ConversationError('draft_not_pending', 'This draft is no longer waiting for confirmation.', 409);
    }
    const out: ChatMessage[] = [];

    if (action === 'cancel') {
      if (!(await this.drafts.drafts.settle(draft.view.id, 'cancelled', null, now))) {
        throw new ConversationError('draft_not_pending', 'This draft is no longer waiting for confirmation.', 409);
      }
      const card = await this.drafts.refreshBlock(this.drafts.withStatus(draft, 'cancelled', null));
      if (card) out.push(card);
      out.push(
        await this.appendAgent(
          conversation.id,
          'All right, I canceled the draft. If you need anything, just tell me what is going on.',
          [],
          this.rulesTrace('cancel_draft', `The employee canceled draft ${draft.view.id}.`, [
            { label: `canceled draft ${draft.view.id}` },
          ]),
        ),
      );
      return out;
    }

    // Locks the draft before calling the service desk (avoids a double confirmation).
    if (!(await this.drafts.drafts.settle(draft.view.id, 'confirmed', null, now))) {
      throw new ConversationError('draft_not_pending', 'This draft has already been confirmed.', 409);
    }
    const sd = this.serviceDesk.forActor(user.employeeId);
    // The draft number restarts if the app database is emptied; the conversation id never repeats.
    const key = `draft-${draft.conversationId}-${draft.view.id}`;
    let ticket: TicketView;
    try {
      if (draft.view.kind === 'create') {
        const d = draft.view.data;
        ticket = await sd.createTicket(
          {
            type: d.type,
            category: d.category,
            title: d.title,
            description: d.description,
            priority: d.priority,
            priorityReason: d.priorityReason,
            impact: d.impact,
            source: 'agent',
            // Duplicates were already checked when the draft was prepared.
            confirmedNotDuplicate: true,
          },
          key,
        );
      } else if (draft.view.kind === 'comment') {
        ticket = await sd.addComment(draft.view.data.ticketId, { body: draft.view.data.text }, key);
      } else {
        ticket = await sd.reopenTicket(draft.view.data.ticketId, { reason: draft.view.data.text }, key);
      }
    } catch (err) {
      await this.drafts.drafts.reopen(draft.view.id, now);
      if (err instanceof ServiceDeskError && err.kind === 'unavailable') {
        throw new ConversationError(
          'service_desk_unavailable',
          'The ticket system is down right now. Your draft is still saved: try confirming it again shortly.',
          503,
        );
      }
      if (err instanceof ServiceDeskError && err.kind === 'conflict') {
        throw new ConversationError('conflict', err.message, 409);
      }
      throw err;
    }

    await this.drafts.drafts.setTicketId(draft.view.id, ticket.id);
    const card = await this.drafts.refreshBlock(this.drafts.withStatus(draft, 'confirmed', ticket.id));
    if (card) out.push(card);

    const due = ticket.sla.dueAt ? ` An analyst will reply by ${whenRelativeTo(new Date(ticket.sla.dueAt), now)}.` : '';
    const text =
      draft.view.kind === 'create'
        ? `Done: I opened ${ticket.id} with ${PRIORITY_LABELS[ticket.priority].toLowerCase()} priority.${due}`
        : draft.view.kind === 'comment'
          ? `Done, I added the information to ${ticket.id}. The analyst will see it in the ticket history.`
          : `Done, I reopened ${ticket.id}.${due}`;
    const verb = draft.view.kind === 'create' ? 'created' : draft.view.kind === 'comment' ? 'updated' : 'reopened';
    out.push(
      await this.appendAgent(
        conversation.id,
        text,
        [{ type: 'ticket_card', ticket: toTicketSummary(ticket) }],
        this.rulesTrace('confirm_draft', `The employee confirmed draft ${draft.view.id}.`, [
          { label: `${verb} ${ticket.id}`, detail: `Draft ${draft.view.id} confirmed.` },
        ]),
      ),
    );

    // Rule: a critical case goes straight to an analyst.
    if (draft.view.kind === 'create' && ticket.priority === 'critical') {
      const result = await this.handoff(await this.mustFind(conversation.id), {
        reason: 'critical',
        group: 'N2',
        ticketId: ticket.id,
        confidence: 1,
        summary: `Critical ticket ${ticket.id}: ${ticket.title}. ${ticket.description}`,
      });
      out.push(...result.messages);
    }
    return out;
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

  private appendAgent(conversationId: string, text: string, blocks: readonly MessageBlock[], trace: AgentTrace) {
    return this.repo.appendMessage(
      conversationId,
      { role: 'agent', authorId: null, authorName: AGENT_NAME, text, blocks, trace },
      this.clock(),
    );
  }

  private appendSystem(conversationId: string, text: string) {
    return this.repo.appendMessage(
      conversationId,
      { role: 'system', authorId: null, authorName: null, text },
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
      return await this.responder.respond(ctx, emit);
    } catch (err) {
      this.log('failed to generate a reply', err);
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
