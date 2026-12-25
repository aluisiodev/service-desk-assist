import type { HandoffReason, SupportGroup } from '@sda/domain';
import type { ActorTicketDesk, OnRetry, TicketDesk } from '@sda/ticket-desk';
import type { AgentStep, AgentTrace, ChatMessage, DraftView, MessageBlock } from '../../lib/chat';
import type { Language } from '../../lib/i18n';
import type { SessionUser } from '../auth/sessions';
import type { Conversation } from '../conversations/repository';

/**
 * Contract between the chat and "who replies". The LLM agent (Mastra) and basic mode
 * (rules, no AI) implement the same interface; the conversation service does not know
 * which one is in use. That is what allows plan B/C when an AI provider fails.
 */
export interface AgentContext {
  readonly conversation: Conversation;
  readonly user: SessionUser;
  /** Conversation history, including the current message (last one). */
  readonly history: readonly ChatMessage[];
  readonly text: string;
  /** Language of the screens of the employee, for when the message does not say which one to reply in. */
  readonly language?: Language;
  /** Id of the current message: the base for the idempotency keys of the actions. */
  readonly messageId: string;
  readonly now: Date;
  /** Draft waiting for confirmation in this conversation, if any. */
  readonly pendingDraft?: DraftView | null;
  /** Moment (ms) when the AI has to be done, so that slow providers in a row do not add up. */
  readonly aiDeadline?: number;
}

/** Progress sent to the browser while the reply is generated. */
export type AgentEvent =
  { readonly type: 'step'; readonly step: AgentStep } | { readonly type: 'text'; readonly delta: string };
export type AgentEmitter = (event: AgentEvent) => void;

export interface AgentReplyMessage {
  readonly text: string;
  readonly blocks?: readonly MessageBlock[];
  readonly trace: AgentTrace;
}

export interface HandoffRequest {
  readonly reason: HandoffReason;
  readonly group: SupportGroup;
  /** Case summary, so the analyst does not have to ask everything again. */
  readonly summary: string;
  readonly confidence?: number;
  /** Related ticket, which is also transferred in the service desk. */
  readonly ticketId?: string;
}

export interface AgentReply {
  readonly messages: readonly AgentReplyMessage[];
  readonly handoff?: HandoffRequest;
}

export interface AgentResponder {
  /** Name shown in the decision record (e.g. "gemini-flash-lite" or "basic mode"). */
  readonly name: string;
  respond(ctx: AgentContext, emit?: AgentEmitter): Promise<AgentReply>;
}

/**
 * AI provider failure (quota, down, invalid key, timeout).
 * Tells the fallback chain to try the next one.
 */
export class ResponderUnavailableError extends Error {
  constructor(
    readonly responder: string,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'ResponderUnavailableError';
  }
}

/** Access to the service desk for one reply, watching the retries (they go to the trace). */
export interface ServiceDeskAccess {
  forActor(employeeId: string, opts?: { onRetry?: OnRetry }): ActorTicketDesk;
  searchArticles: TicketDesk['searchArticles'];
  /** How the connected system writes its ticket numbers. */
  readonly numbers: TicketDesk['numbers'];
}

/** The ticket desk as the assistant sees it: always on behalf of the person in the conversation. */
export function agentAccess(desk: TicketDesk): ServiceDeskAccess {
  return {
    forActor: (employeeId, opts) => desk.forActor(employeeId, { viaAgent: true, onRetry: opts?.onRetry }),
    searchArticles: desk.searchArticles,
    numbers: desk.numbers,
  };
}
