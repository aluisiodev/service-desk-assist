import { addBusinessMinutes, businessMinutesPerDay, DEFAULT_CALENDAR, type BusinessCalendar } from './business-time';
import { SLA_RUNNING_STATUSES, type Priority, type SlaInfo, type Ticket } from './types';

/**
 * Service desk deadlines. The deadline applies to the first reply and to every update
 * from support; once it passes, the ticket is overdue.
 *
 * "Critical" uses clock time because there is a 24-hour on-call shift for critical tickets.
 */
export interface SlaRule {
  readonly clock: 'calendar' | 'business';
  readonly minutes: number;
  readonly label: string;
}

export const SLA_POLICY: Record<Priority, SlaRule> = {
  critical: { clock: 'calendar', minutes: 60, label: '1 hour' },
  high: { clock: 'business', minutes: 4 * 60, label: '4 business hours' },
  medium: { clock: 'business', minutes: 3 * businessMinutesPerDay(), label: '3 business days' },
  low: { clock: 'business', minutes: 5 * businessMinutesPerDay(), label: '5 business days' },
};

/** When a ticket with this priority is due, counting from `reference`. */
export function computeDueAt(priority: Priority, reference: Date, cal: BusinessCalendar = DEFAULT_CALENDAR): Date {
  const rule = SLA_POLICY[priority];
  return rule.clock === 'calendar'
    ? new Date(reference.getTime() + rule.minutes * 60_000)
    : addBusinessMinutes(reference, rule.minutes, cal);
}

/** Deadline status of a ticket right now. */
export function computeSla(
  ticket: Pick<Ticket, 'priority' | 'status' | 'slaReferenceAt'>,
  now: Date,
  cal: BusinessCalendar = DEFAULT_CALENDAR,
): SlaInfo {
  const target = SLA_POLICY[ticket.priority].label;
  if (!SLA_RUNNING_STATUSES.includes(ticket.status)) {
    return { dueAt: null, overdue: false, target, paused: true };
  }
  const dueAt = computeDueAt(ticket.priority, new Date(ticket.slaReferenceAt), cal);
  return { dueAt: dueAt.toISOString(), overdue: now.getTime() > dueAt.getTime(), target, paused: false };
}
