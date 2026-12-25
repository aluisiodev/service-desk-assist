import { analystCanWrite, employeeCanSend, MAX_EMPLOYEE_MESSAGES_PER_SESSION, nextRoute } from '@sda/domain';
import type { AgentTrace, ChatActionResult, ChatMessage, ChatSnapshot, ConversationView } from '../../lib/chat';
import type { Language } from '../../lib/i18n';
import { formatTime } from '../../lib/format';
import type { AgentEmitter, AgentReply, AgentResponder, HandoffRequest, ServiceDeskAccess } from '../agent/types';
import type { SessionUser } from '../auth/sessions';
import { logger, withLogFields, type Logger } from '../log';
import type { Draft } from '../drafts/repository';
import type { DraftService } from '../drafts/service';
import { isApproval, isCancellation } from '../drafts/text-replies';
import { withoutSecrets } from '../privacy/secrets';
import { DraftConfirmations } from './confirmations';
import { ConversationError } from './errors';
import { AGENT_NAME, ConversationFlow } from './flow';
import type { Conversation, ConversationRepository } from './repository';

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

const HISTORY_LIMIT = 16;

/**
 * Orchestrates the chat: stores messages, respects the conversation state (the agent stays
 * silent while an analyst has it), applies the message limit and publishes the replies. The
 * state changes are in `ConversationFlow` and the confirmed drafts in `DraftConfirmations`. It
 * does not know whether the AI or basic mode is the one replying.
 */
export class ConversationService {
  private readonly repo: ConversationRepository;
  private readonly responder: AgentResponder;
  private readonly drafts: DraftService;
  private readonly clock: () => Date;
  private readonly log: Logger;
  private readonly flow: ConversationFlow;
  private readonly confirmations: DraftConfirmations;

  constructor(deps: ConversationServiceDeps) {
    this.repo = deps.repo;
    this.responder = deps.responder;
    this.drafts = deps.drafts;
    this.clock = deps.clock ?? (() => new Date());
    this.log = deps.log ?? logger('conversations');
    const shared = { repo: this.repo, serviceDesk: deps.serviceDesk, clock: this.clock, log: this.log };
    this.flow = new ConversationFlow(shared);
    this.confirmations = new DraftConfirmations({ ...shared, flow: this.flow, drafts: this.drafts });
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
    if (active) await this.flow.apply(active, { type: 'close', by: 'employee' }, 'You closed this conversation.');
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
    language?: Language,
  ): Promise<ChatActionResult> {
    const conversation = await this.getOrStart(user);
    return withLogFields({ conversation: conversation.id }, () =>
      this.receive(user, conversation, text, onEvent, language),
    );
  }

  private async receive(
    user: SessionUser,
    start: Conversation,
    rawText: string,
    onEvent?: (e: SendEvent) => void,
    language?: Language,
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
        await this.flow.appendSystem(
          conversation.id,
          `You have used all ${MAX_EMPLOYEE_MESSAGES_PER_SESSION} assistant messages in this session. I called an analyst to continue with you.`,
        ),
      );
      const result = await this.flow.handoff(conversation, {
        reason: 'message_limit',
        group: 'N1',
        summary: `${user.name} reached the limit of ${MAX_EMPLOYEE_MESSAGES_PER_SESSION} assistant messages in this session. Last message: "${text}"`,
      });
      out.push(...result.messages);
      return { conversation: this.toView(await this.flow.find(conversation.id)), messages: out };
    }

    if (route === 'agent') {
      const pending = await this.drafts.drafts.findPending(conversation.id);

      if (pending && isApproval(text) && (await this.confirmations.isLastReply(conversation.id, pending))) {
        // Confirmation by text ("yes, go ahead"): no AI, the rule is unambiguous.
        out.push(...(await this.confirmations.settle(user, conversation, pending, 'confirm')));
      } else if (pending && isCancellation(text)) {
        out.push(...(await this.confirmations.settle(user, conversation, pending, 'cancel')));
      } else {
        const history = await this.repo.listRecentMessages(conversation.id, HISTORY_LIMIT);
        const reply = await this.safeRespond(
          {
            conversation,
            user,
            history,
            text,
            ...(language ? { language } : {}),
            messageId: employeeMessage.id,
            now: this.clock(),
            pendingDraft: pending?.view ?? null,
          },
          onEvent,
        );
        out.push(...(await this.publishReply(conversation.id, reply, pending)));
      }
    }

    conversation = await this.flow.find(conversation.id);
    // Warns once, when the last assistant message has just been used.
    if (
      route === 'agent' &&
      conversation.status === 'agent' &&
      conversation.employeeMessageCount === MAX_EMPLOYEE_MESSAGES_PER_SESSION
    ) {
      out.push(
        await this.flow.appendSystem(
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
        out.push(...(await this.flow.handoff(await this.flow.find(conversationId), reply.handoff)).messages);
      } catch (err) {
        // An analyst arrived between the reply and the handoff: there is nobody left to call.
        if (!(err instanceof ConversationError) || (await this.flow.find(conversationId)).status === 'agent') throw err;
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
  handoff(conversation: Conversation, request: HandoffRequest) {
    return this.flow.handoff(conversation, request);
  }

  /** Finishes the confirmations interrupted when the process stopped. */
  resumeConfirmations(): Promise<number> {
    return this.confirmations.resume();
  }

  // ─── Analyst ───────────────────────────────────────────────────────────────

  async assume(analyst: SessionUser, conversationId: string): Promise<Conversation> {
    const c = await this.flow.find(conversationId);
    return this.flow.apply(
      c,
      { type: 'assume', analystId: analyst.employeeId },
      `${analyst.name} took over · agent paused · ${formatTime(this.clock().toISOString())}`,
      { assignedAnalystName: analyst.name },
    );
  }

  async returnToAgent(analyst: SessionUser, conversationId: string): Promise<Conversation> {
    const c = await this.flow.find(conversationId);
    return this.flow.apply(
      c,
      { type: 'return_to_agent', analystId: analyst.employeeId },
      `${analyst.name} handed the conversation back to Service-desk assist · ${formatTime(this.clock().toISOString())}`,
      { assignedAnalystName: null },
    );
  }

  async closeByAnalyst(analyst: SessionUser, conversationId: string): Promise<Conversation> {
    const c = await this.flow.find(conversationId);
    return this.flow.apply(
      c,
      { type: 'close', by: 'analyst', analystId: analyst.employeeId },
      `Conversation closed by ${analyst.name} · ${formatTime(this.clock().toISOString())}`,
      // Whoever closed it is recorded, even without having taken it (e.g. conversation with the agent).
      { assignedAnalystName: c.assignedAnalystName ?? analyst.name },
    );
  }

  async sendAnalystMessage(analyst: SessionUser, conversationId: string, text: string): Promise<ChatMessage> {
    const c = await this.flow.find(conversationId);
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
    const conversation = await this.flow.find(draft.conversationId);
    if (conversation.status === 'closed')
      throw new ConversationError('closed', 'This conversation has been closed.', 409);
    const messages = await withLogFields({ conversation: conversation.id }, () =>
      this.confirmations.settle(user, conversation, draft, action),
    );
    return { conversation: this.toView(await this.flow.find(conversation.id)), messages };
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
