import { canReopen } from './reopen';
import { textSimilarity } from './similarity';
import type { SupportPolicy } from './sla';
import { toTicketView } from './ticket-view';
import { isOpenStatus, type SimilarTicket, type Ticket } from './types';

/*
 * How alike two problems are, from 0 to 1, and what happens from each point on. The assistant asks
 * earlier than the ticket desk refuses, because asking costs one message and refusing blocks a ticket.
 */
/** The ticket shows up as a candidate for duplicate/reopening. */
export const SIMILAR_SUGGEST_THRESHOLD = 0.4;
/** The assistant shows the existing ticket and asks, instead of preparing a draft. */
export const DUPLICATE_ASK_THRESHOLD = 0.6;
/** The ticket desk refuses the new ticket, unless the employee said that it is a different problem. */
export const DUPLICATE_BLOCK_THRESHOLD = 0.8;
const CATEGORY_BONUS = 0.15;
const MAX_MATCHES = 5;

/**
 * Duplicate candidates for a problem described in free text: open tickets (update instead
 * of duplicating) and tickets resolved up to 7 days ago (can be reopened).
 */
export function rankSimilarTickets(
  tickets: readonly Ticket[],
  problem: { readonly text: string; readonly category?: string | undefined },
  now: Date,
  policy?: SupportPolicy,
): SimilarTicket[] {
  const matches: SimilarTicket[] = [];
  for (const ticket of tickets) {
    const open = isOpenStatus(ticket.status);
    if (!open && !canReopen(ticket, now)) continue;
    let score = textSimilarity(problem.text, `${ticket.title} ${ticket.description}`);
    if (problem.category !== undefined && problem.category === ticket.category) score += CATEGORY_BONUS;
    score = Math.min(1, Math.round(score * 100) / 100);
    if (score < SIMILAR_SUGGEST_THRESHOLD) continue;
    matches.push({
      ticket: toTicketView(ticket, now, policy),
      score,
      reason: open ? 'open_duplicate' : 'reopenable',
    });
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, MAX_MATCHES);
}

/** The open ticket that is almost the same problem, if any: the new one must be refused. */
export function blockingDuplicate(matches: readonly SimilarTicket[]): SimilarTicket | undefined {
  return matches.find((m) => m.reason === 'open_duplicate' && m.score >= DUPLICATE_BLOCK_THRESHOLD);
}
