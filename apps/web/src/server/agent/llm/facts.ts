import { isOpenStatus, ticketNumber, type TicketStatus } from '@sda/domain';
import type { MessageBlock } from '../../../lib/chat';
import { formatDue } from '../../../lib/format';
import { draftNumbersIn, type Facts } from './claims';
import { buildInstructions } from './instructions';
import type { TurnState } from './turn';

/**
 * What the model may state in this reply: what really happened in the conversation, and every
 * number and deadline it could have read (instructions, messages, cards, tool results).
 */
export function factsOf(turn: TurnState): Facts {
  const { ctx } = turn;
  const findTicketNumbers = (text: string) => turn.deps.serviceDesk.numbers.findAll(text);
  const saved = ctx.history
    .flatMap((m) => m.blocks)
    .flatMap((b) => (b.type === 'ticket_draft' && b.draft.status === 'confirmed' ? [b.draft.kind] : []));
  const sources = [
    buildInstructions(turn),
    ctx.text,
    // Earlier replies count: they went through the same check when they were written.
    ...ctx.history.flatMap((m) => [m.text, ...m.blocks.flatMap((b) => sourcesIn(b, ctx.now))]),
    ...turn.evidence,
  ].join('\n');
  return {
    created: saved.includes('create'),
    updated: saved.includes('comment'),
    reopened: saved.includes('reopen'),
    transferred: turn.handoff !== null || ctx.conversation.handoffAt !== null,
    inProgress:
      [...turn.tickets.values()].some((t) => beingHandled(t.status)) ||
      ctx.history.flatMap((m) => m.blocks).some((b) => shownTickets(b).some((t) => beingHandled(t.status))),
    draftReplaced: turn.draft?.kind === 'create' && ctx.pendingDraft?.kind === 'create',
    numbers: new Set([...findTicketNumbers(sources), ...draftNumbersIn(sources)]),
    findTicketNumbers,
    sources,
  };
}

/** An analyst already took the ticket. */
export const beingHandled = (status: TicketStatus): boolean => isOpenStatus(status) && status !== 'awaiting_analyst';
const shownTickets = (b: MessageBlock) =>
  b.type === 'ticket_card' ? [b.ticket] : b.type === 'ticket_list' ? b.tickets : [];

function sourcesIn(b: MessageBlock, now: Date): string[] {
  switch (b.type) {
    case 'ticket_card':
    case 'ticket_list':
      return (b.type === 'ticket_card' ? [b.ticket] : b.tickets).map(
        (t) => `${ticketNumber(t.id)} ${t.slaTarget} ${t.dueAt ? formatDue(new Date(t.dueAt), now) : ''}`,
      );
    case 'ticket_draft': {
      const { draft: d } = b;
      const due =
        d.kind === 'create'
          ? `${d.data.slaTarget} ${formatDue(new Date(d.data.dueAt), now)}`
          : ticketNumber(d.data.ticketId);
      return [`${d.id} ${d.ticketId ? ticketNumber(d.ticketId) : ''} ${due}`];
    }
    case 'article':
      return [b.body];
    case 'quick_replies':
      return [];
  }
}
