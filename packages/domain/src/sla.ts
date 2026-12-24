import { addBusinessMinutes, businessMinutesPerDay, DEFAULT_CALENDAR, type BusinessCalendar } from './business-time';
import { SLA_RUNNING_STATUSES, type Priority, type SlaInfo, type Ticket } from './types';

/**
 * Service desk deadlines. The deadline applies to the first reply and to every update
 * from support; once it passes, the ticket is overdue. An update is something recorded in the
 * ticket by an analyst: a comment or a new status. What is only said in the chat does not count.
 *
 * "Critical" uses clock time by default because there is a 24-hour on-call shift for critical tickets.
 */
export interface SlaRule {
  readonly clock: 'calendar' | 'business';
  readonly minutes: number;
  readonly label: string;
}

/** What each company decides: when it works and how long it takes to reply. */
export interface SupportPolicy extends BusinessCalendar {
  readonly sla: Readonly<Record<Priority, SlaRule>>;
  /** Until when an analyst answers a conversation that was handed off (critical uses `sla.critical`). */
  readonly handoff: SlaRule;
}

/** Texts accepted as a deadline: "1 hour", "30 minutes", "4 business hours", "3 business days"… */
const DEADLINE = /^([1-9]\d{0,3}) (business )?(minute|hour|day)s?$/i;

/** Reads a deadline written by a person. Null if it is not one. */
export function parseDeadline(text: string, cal: BusinessCalendar = DEFAULT_CALENDAR): SlaRule | null {
  const match = DEADLINE.exec(text.trim().replace(/\s+/g, ' '));
  if (!match) return null;
  const amount = Number(match[1]);
  const business = match[2] !== undefined;
  const unit = match[3]!.toLowerCase();
  const day = business ? businessMinutesPerDay(cal) : 24 * 60;
  const minutes = amount * (unit === 'day' ? day : unit === 'hour' ? 60 : 1);
  return {
    clock: business ? 'business' : 'calendar',
    minutes,
    label: `${amount} ${business ? 'business ' : ''}${unit}${amount === 1 ? '' : 's'}`,
  };
}

export const DEFAULT_DEADLINES: Readonly<Record<Priority, string>> = {
  critical: '1 hour',
  high: '4 business hours',
  medium: '3 business days',
  low: '5 business days',
};

export const DEFAULT_HANDOFF_DEADLINE = '2 business hours';

/** The policy with these deadlines. Throws if one of them cannot be read. */
export function supportPolicy(
  cal: BusinessCalendar = DEFAULT_CALENDAR,
  deadlines: Readonly<Record<Priority, string>> = DEFAULT_DEADLINES,
  handoffDeadline: string = DEFAULT_HANDOFF_DEADLINE,
): SupportPolicy {
  const read = (what: string, text: string): SlaRule => {
    const parsed = parseDeadline(text, cal);
    if (!parsed) throw new Error(`Invalid deadline for ${what}: "${text}"`);
    return parsed;
  };
  const rule = (priority: Priority) => read(priority, deadlines[priority]);
  return {
    ...cal,
    sla: { critical: rule('critical'), high: rule('high'), medium: rule('medium'), low: rule('low') },
    handoff: read('handoffs', handoffDeadline),
  };
}

export const DEFAULT_POLICY: SupportPolicy = supportPolicy();

/** When a ticket with this priority is due, counting from `reference`. */
export const computeDueAt = (priority: Priority, reference: Date, policy: SupportPolicy = DEFAULT_POLICY): Date =>
  dueAfter(policy.sla[priority], reference, policy);

/** When a deadline that starts at `reference` ends. */
export function dueAfter(rule: SlaRule, reference: Date, policy: SupportPolicy): Date {
  return rule.clock === 'calendar'
    ? new Date(reference.getTime() + rule.minutes * 60_000)
    : addBusinessMinutes(reference, rule.minutes, policy);
}

/** Deadline status of a ticket right now. */
export function computeSla(
  ticket: Pick<Ticket, 'priority' | 'status' | 'slaReferenceAt'>,
  now: Date,
  policy: SupportPolicy = DEFAULT_POLICY,
): SlaInfo {
  const target = policy.sla[ticket.priority].label;
  if (!SLA_RUNNING_STATUSES.includes(ticket.status)) {
    return { dueAt: null, overdue: false, target, paused: true };
  }
  const dueAt = computeDueAt(ticket.priority, new Date(ticket.slaReferenceAt), policy);
  return { dueAt: dueAt.toISOString(), overdue: now.getTime() > dueAt.getTime(), target, paused: false };
}
