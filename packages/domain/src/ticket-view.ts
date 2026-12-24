import { canReopen } from './reopen';
import { computeSla, DEFAULT_POLICY, type SupportPolicy } from './sla';
import type { Ticket, TicketView } from './types';

/** Adds the derived fields to the ticket (deadline and whether it can be reopened). */
export function toTicketView(ticket: Ticket, now: Date, policy: SupportPolicy = DEFAULT_POLICY): TicketView {
  return { ...ticket, sla: computeSla(ticket, now, policy), canReopen: canReopen(ticket, now) };
}

/** The number as people read and write it. A system with only digits gets a #: "1234" could be anything. */
export const ticketNumber = (id: string): string => (/^\d+$/.test(id) ? `#${id}` : id);
