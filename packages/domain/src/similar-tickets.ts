import type { BusinessCalendar } from './business-time';
import { canReopen } from './reopen';
import { textSimilarity } from './similarity';
import { toTicketView } from './ticket-view';
import { isOpenStatus, type SimilarTicket, type Ticket } from './types';

/** Above this, a new ticket is considered a duplicate of an open one. */
export const DUPLICATE_BLOCK_THRESHOLD = 0.8;
/** Above this, the ticket shows up as a candidate for duplicate/reopening. */
export const SIMILAR_SUGGEST_THRESHOLD = 0.4;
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
  calendar?: BusinessCalendar,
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
      ticket: toTicketView(ticket, now, calendar),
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
