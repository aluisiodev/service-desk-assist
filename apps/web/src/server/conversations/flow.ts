import { handoffDueAt, handoffTargetLabel, transition, type ConversationAction } from '@sda/domain';
import type { AgentTrace, ChatMessage, MessageBlock } from '../../lib/chat';
import { formatDue, formatTime } from '../../lib/format';
import type { HandoffRequest, ServiceDeskAccess } from '../agent/types';
import { company } from '../company';
import type { Logger } from '../log';
import { ConversationError } from './errors';
import type { Conversation, ConversationChanges, ConversationRepository } from './repository';

export const AGENT_NAME = 'Service-desk assist';

export interface ConversationFlowDeps {
  readonly repo: ConversationRepository;
  readonly serviceDesk: ServiceDeskAccess;
  readonly clock: () => Date;
  readonly log: Logger;
}

/**
 * The state of a conversation: every change goes through the state machine and is saved with
 * concurrency control, with the notice people see in the chat.
 */
export class ConversationFlow {
  constructor(private readonly deps: ConversationFlowDeps) {}

  /** Hands off to an analyst: changes the state, posts a notice and transfers the related ticket. */
  async handoff(
    conversation: Conversation,
    request: HandoffRequest,
  ): Promise<{ conversation: Conversation; messages: ChatMessage[] }> {
    const now = this.deps.clock();
    const updated = await this.apply(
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
        await this.deps.serviceDesk.forActor(conversation.employeeId).transferTicket(
          request.ticketId,
          { group: request.group, summary: request.summary },
          // The version changes on every transfer, so a later one of the same ticket is not taken for a repeat.
          `handoff-${conversation.id}-${updated.version}`,
        );
      } catch (err) {
        // The conversation is already in the queue; the analyst can transfer the ticket later.
        this.deps.log.warn('could not transfer the ticket', { ticket: request.ticketId }, err);
      }
    }

    const due = handoffDueAt(request.reason, now, company().policy);
    const messages = [
      await this.deps.repo.appendMessage(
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

  /** With an `id`, sending the same message again keeps the first one. */
  appendAgent(conversationId: string, text: string, blocks: readonly MessageBlock[], trace: AgentTrace, id?: string) {
    return this.deps.repo.appendMessage(
      conversationId,
      { ...(id ? { id } : {}), role: 'agent', authorId: null, authorName: AGENT_NAME, text, blocks, trace },
      this.deps.clock(),
    );
  }

  appendSystem(conversationId: string, text: string, id?: string) {
    return this.deps.repo.appendMessage(
      conversationId,
      { ...(id ? { id } : {}), role: 'system', authorId: null, authorName: null, text },
      this.deps.clock(),
    );
  }

  async find(id: string): Promise<Conversation> {
    const c = await this.deps.repo.findById(id);
    if (!c) throw new ConversationError('not_found', 'Conversation not found.', 404);
    return c;
  }

  /** Validates the action in the state machine and saves it with concurrency control. */
  async apply(
    c: Conversation,
    action: ConversationAction,
    systemNote: string | null,
    extra: ConversationChanges = {},
  ): Promise<Conversation> {
    const result = transition(c, action);
    if (!result.ok) throw new ConversationError(result.code, result.message, 409);
    const now = this.deps.clock();
    const changes: ConversationChanges = {
      ...extra,
      status: result.next.status,
      assignedAnalystId: result.next.assignedAnalystId,
      ...(result.next.status === 'closed' && action.type === 'close'
        ? { closedBy: action.by, closedAt: now.toISOString() }
        : {}),
    };
    const updated = await this.deps.repo.update(c, changes, now);
    if (!updated) {
      throw new ConversationError(
        'conflict',
        'The conversation changed while you were acting. Refresh and try again.',
        409,
      );
    }
    if (systemNote) {
      await this.deps.repo.appendMessage(
        c.id,
        { role: 'system', authorId: null, authorName: null, text: systemNote },
        now,
      );
    }
    return updated;
  }
}
