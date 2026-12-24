import { PRIORITY_LABELS, ticketNumber, type TicketView } from '@sda/domain';
import { ServiceDeskError, type ActorTicketDesk } from '@sda/ticket-desk';
import { z } from 'zod';
import type { AgentTrace, ChatMessage, DraftView } from '../../lib/chat';
import { formatDue, formatTime } from '../../lib/format';
import { toTicketSummary } from '../agent/ticket-summary';
import type { ServiceDeskAccess } from '../agent/types';
import type { SessionUser } from '../auth/sessions';
import type { Draft } from '../drafts/repository';
import type { DraftService } from '../drafts/service';
import { withLogFields, type Logger } from '../log';
import { ConversationError } from './errors';
import type { ConversationFlow } from './flow';
import type { Conversation, ConversationRepository } from './repository';

const RULES_ENGINE = 'service desk rules (no AI)';
const MAX_ESCALATION_ATTEMPTS = 3;
/** After this, a confirmation still running is considered abandoned (longer than all the retries together). */
const CONFIRMATION_LEASE_MS = 3 * 60_000;
/** An older confirmation is only finished if the employee presses Confirm again. */
const RESUME_WINDOW_MS = 24 * 60 * 60_000;

export interface DraftConfirmationsDeps {
  readonly flow: ConversationFlow;
  readonly repo: ConversationRepository;
  readonly serviceDesk: ServiceDeskAccess;
  readonly drafts: DraftService;
  readonly clock: () => Date;
  readonly log: Logger;
}

/**
 * Turns confirmed drafts into tickets, comments and reopenings. It is the only place where the
 * chat writes what the employee asked for, always after their confirmation.
 */
export class DraftConfirmations {
  private readonly flow: ConversationFlow;
  private readonly repo: ConversationRepository;
  private readonly serviceDesk: ServiceDeskAccess;
  private readonly drafts: DraftService;
  private readonly clock: () => Date;
  private readonly log: Logger;

  constructor(deps: DraftConfirmationsDeps) {
    this.flow = deps.flow;
    this.repo = deps.repo;
    this.serviceDesk = deps.serviceDesk;
    this.drafts = deps.drafts;
    this.clock = deps.clock;
    this.log = deps.log;
  }

  /** Confirms or cancels a draft. */
  async settle(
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
      await this.flow.appendAgent(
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
  async resume(): Promise<number> {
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
      await this.flow.appendAgent(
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
    const closed = (await this.flow.find(conversationId)).status === 'closed';
    const why = down
      ? `The ticket system did not answer when draft ${view.id} was confirmed · ${formatTime(now.toISOString())}.`
      : `Draft ${view.id} could not be saved · ${formatTime(now.toISOString())}. ${err.message}`;
    const next = closed
      ? ' Start a new conversation to try again.'
      : down
        ? ' The draft is still here: press Confirm again shortly. It is never saved twice.'
        : '';
    await this.flow.appendSystem(conversationId, why + next, `failed-${conversationId}-${view.id}`);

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
  async isLastReply(conversationId: string, draft: Draft): Promise<boolean> {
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
    return this.flow.appendAgent(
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
      const current = await this.flow.find(conversationId);
      if (current.status === 'agent') {
        try {
          return (await this.flow.handoff(current, request)).messages;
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
        .forActor((await this.flow.find(conversationId)).employeeId)
        .transferTicket(
          ticket.id,
          { group: request.group, summary: request.summary },
          `critical-${conversationId}-${ticket.id}`,
        );
    } catch (err) {
      this.log.warn('could not transfer the ticket', { ticket: ticket.id }, err);
      text = `${ticketNumber(ticket.id)} is critical, but I could not send it to N2 support. The analyst needs to transfer it.`;
    }
    return [await this.flow.appendSystem(conversationId, text)];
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
}
