import type { Priority, TicketStatus } from '@sda/domain';

import { companyTimeZone } from './time-zone';

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Formatter in the company's time zone, created once. */
function inCompanyZone(name: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const timeZone = companyTimeZone();
  const key = `${name} ${timeZone}`;
  let format = formatters.get(key);
  if (!format) formatters.set(key, (format = new Intl.DateTimeFormat('en-GB', { ...options, timeZone })));
  return format;
}

/** "16 Oct" */
export const formatDayMonth = (iso: string): string =>
  inCompanyZone('day', { day: '2-digit', month: 'short' }).format(new Date(iso));

/** "14:20" */
export const formatTime = (iso: string): string =>
  inCompanyZone('time', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/** "16 Oct, 14:20" */
export const formatDateTime = (iso: string): string => `${formatDayMonth(iso)}, ${formatTime(iso)}`;

/** "13:43" if it is today; "28 Oct, 08:40" if it is another day. */
export const formatDue = (due: Date, now: Date): string =>
  formatDayMonth(due.toISOString()) === formatDayMonth(now.toISOString())
    ? formatTime(due.toISOString())
    : formatDateTime(due.toISOString());

/** "just now", "25 min ago", "3 h ago", "5 days ago" */
export function formatRelative(iso: string, now: Date = new Date()): string {
  const minutes = Math.round((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

export const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

/** Status dot color. */
export const TICKET_STATUS_DOT: Record<TicketStatus, string> = {
  awaiting_analyst: 'bg-warning',
  in_progress: 'bg-primary',
  awaiting_user: 'bg-violet',
  approved: 'bg-success',
  resolved: 'bg-success',
  closed: 'bg-ink-3/40',
};

export const TICKET_STATUS_TEXT: Record<TicketStatus, string> = {
  awaiting_analyst: 'text-warning-text',
  in_progress: 'text-primary-text',
  awaiting_user: 'text-violet-text',
  approved: 'text-success-text',
  resolved: 'text-success-text',
  closed: 'text-ink-3',
};

export const PRIORITY_DOT: Record<Priority, string> = {
  critical: 'bg-danger',
  high: 'bg-warning',
  medium: 'bg-ink/40',
  low: 'bg-ink/20',
};
