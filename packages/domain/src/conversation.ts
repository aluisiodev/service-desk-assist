import { z } from 'zod';
import { DEFAULT_POLICY, dueAfter, type SlaRule, type SupportPolicy } from './sla';

/**
 * States of a chat conversation (not to be confused with a ticket's status).
 *
 *   agent ──transfer──▶ waiting_analyst ──assume──▶ with_analyst
 *     ▲                     │                          │
 *     └────────return───────┴──────────return──────────┘
 *   (any open state) ──close──▶ closed
 *
 * Rule: while the conversation is with an analyst (or waiting for one), the agent
 * does not reply.
 */
export const CONVERSATION_STATUSES = ['agent', 'waiting_analyst', 'with_analyst', 'closed'] as const;
export const ConversationStatusSchema = z.enum(CONVERSATION_STATUSES);
export type ConversationStatus = z.infer<typeof ConversationStatusSchema>;

export const CONVERSATION_STATUS_LABELS: Record<ConversationStatus, string> = {
  agent: 'Handled by the agent',
  waiting_analyst: 'Waiting for an analyst',
  with_analyst: 'Handled by an analyst',
  closed: 'Closed',
};

/** Why the conversation went to an analyst (handoff). */
export const HANDOFF_REASONS = [
  'employee_request',
  'critical',
  'security',
  'overdue',
  'low_confidence',
  'message_limit',
] as const;
export const HandoffReasonSchema = z.enum(HANDOFF_REASONS);
export type HandoffReason = z.infer<typeof HandoffReasonSchema>;

export const HANDOFF_REASON_LABELS: Record<HandoffReason, string> = {
  employee_request: 'Employee asked for an analyst',
  critical: 'Critical case',
  security: 'Possible security incident',
  overdue: 'Overdue ticket',
  low_confidence: 'Agent not confident enough to decide',
  message_limit: 'Session message limit',
};

export const CLOSED_BY = ['agent', 'analyst', 'employee'] as const;
export const ClosedBySchema = z.enum(CLOSED_BY);
export type ClosedBy = z.infer<typeof ClosedBySchema>;

/**
 * Limit: 30 employee messages per session (conversation). Only messages answered by
 * the assistant count (the ones that use AI); a conversation with an analyst has no limit.
 */
export const MAX_EMPLOYEE_MESSAGES_PER_SESSION = 30;

export interface ConversationState {
  readonly status: ConversationStatus;
  readonly assignedAnalystId: string | null;
}

export type ConversationAction =
  | { readonly type: 'transfer'; readonly reason: HandoffReason; readonly summary: string }
  | { readonly type: 'assume'; readonly analystId: string }
  | { readonly type: 'return_to_agent'; readonly analystId: string }
  | { readonly type: 'close'; readonly by: ClosedBy; readonly analystId?: string };

export type TransitionResult =
  | { readonly ok: true; readonly next: ConversationState }
  | { readonly ok: false; readonly code: TransitionErrorCode; readonly message: string };

export type TransitionErrorCode = 'invalid_transition' | 'not_assigned' | 'already_closed';

const fail = (code: TransitionErrorCode, message: string): TransitionResult => ({ ok: false, code, message });

/** Computes the next state, or explains why the action is not allowed right now. */
export function transition(state: ConversationState, action: ConversationAction): TransitionResult {
  if (state.status === 'closed') return fail('already_closed', 'This conversation has already been closed.');

  switch (action.type) {
    case 'transfer':
      if (state.status !== 'agent') {
        return fail('invalid_transition', 'This conversation is already with the support team.');
      }
      return { ok: true, next: { status: 'waiting_analyst', assignedAnalystId: null } };

    case 'assume':
      if (state.status === 'with_analyst') {
        return state.assignedAnalystId === action.analystId
          ? { ok: true, next: state }
          : fail('not_assigned', 'Another analyst has already taken this conversation.');
      }
      // Can be taken from the queue or straight from a conversation with the agent.
      return { ok: true, next: { status: 'with_analyst', assignedAnalystId: action.analystId } };

    case 'return_to_agent':
      if (state.status === 'agent') return fail('invalid_transition', 'This conversation is already with the agent.');
      if (state.status === 'with_analyst' && state.assignedAnalystId !== action.analystId) {
        return fail('not_assigned', 'Only the analyst who took the conversation can hand it back.');
      }
      return { ok: true, next: { status: 'agent', assignedAnalystId: null } };

    case 'close':
      if (action.by === 'analyst' && state.status === 'with_analyst' && state.assignedAnalystId !== action.analystId) {
        return fail('not_assigned', 'Only the analyst who took the conversation can close it.');
      }
      return { ok: true, next: { status: 'closed', assignedAnalystId: state.assignedAnalystId } };
  }
}

/** The agent only replies while the conversation is with it. */
export const agentCanRespond = (status: ConversationStatus): boolean => status === 'agent';

/**
 * Can the employee send one more message? Only a closed conversation says no.
 * The message limit applies to the assistant (see `nextRoute`), never to a conversation
 * with an analyst: nobody should have to start over in the middle of being helped.
 */
export function employeeCanSend(
  status: ConversationStatus,
): { readonly ok: true } | { readonly ok: false; readonly reason: 'closed' } {
  return status === 'closed' ? { ok: false, reason: 'closed' } : { ok: true };
}

/**
 * Where the employee's next message goes:
 * - `agent`: the assistant replies (and the message counts toward the session limit);
 * - `limit_handoff`: the assistant limit is used up, so the conversation goes to an analyst;
 * - `team`: the conversation is with (or waiting for) an analyst; it does not count.
 */
export function nextRoute(status: ConversationStatus, agentMessageCount: number): 'agent' | 'limit_handoff' | 'team' {
  if (!agentCanRespond(status)) return 'team';
  return agentMessageCount >= MAX_EMPLOYEE_MESSAGES_PER_SESSION ? 'limit_handoff' : 'agent';
}

/**
 * Until when an analyst should talk to the employee after the handoff. An urgent case has the
 * deadline of critical tickets; everything else, the one the company set for handoffs.
 */
const handoffRule = (reason: HandoffReason, policy: SupportPolicy): SlaRule =>
  isUrgentHandoff(reason) ? policy.sla.critical : policy.handoff;

/** Goes to the front of the queue. */
export const isUrgentHandoff = (reason: HandoffReason): boolean => reason === 'critical' || reason === 'security';

export const handoffDueAt = (reason: HandoffReason, at: Date, policy: SupportPolicy = DEFAULT_POLICY): Date =>
  dueAfter(handoffRule(reason, policy), at, policy);

/** "2 business hours" */
export const handoffTargetLabel = (reason: HandoffReason, policy: SupportPolicy = DEFAULT_POLICY): string =>
  handoffRule(reason, policy).label;

/** Only the analyst who took the conversation writes in it. */
export const analystCanWrite = (state: ConversationState, analystId: string): boolean =>
  state.status === 'with_analyst' && state.assignedAnalystId === analystId;
