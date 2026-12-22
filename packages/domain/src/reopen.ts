import type { Ticket } from './types';

/** Tickets resolved up to 7 days ago can be reopened (Appendix A). */
export const REOPEN_WINDOW_DAYS = 7;

export function canReopen(ticket: Pick<Ticket, 'status' | 'resolvedAt'>, now: Date): boolean {
  if (ticket.status !== 'resolved' || ticket.resolvedAt === null) return false;
  const elapsedMs = now.getTime() - new Date(ticket.resolvedAt).getTime();
  return elapsedMs >= 0 && elapsedMs <= REOPEN_WINDOW_DAYS * 24 * 60 * 60_000;
}
