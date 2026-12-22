import { DEFAULT_CALENDAR, type BusinessCalendar } from './business-time';
import { canReopen } from './reopen';
import { computeSla } from './sla';
import type { Ticket, TicketView } from './types';

/** Adds the derived fields to the ticket (deadline and whether it can be reopened). */
export function toTicketView(ticket: Ticket, now: Date, cal: BusinessCalendar = DEFAULT_CALENDAR): TicketView {
  return { ...ticket, sla: computeSla(ticket, now, cal), canReopen: canReopen(ticket, now) };
}
