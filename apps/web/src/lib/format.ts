import type { Priority, TicketStatus } from '@sda/domain';

const TZ = 'America/Sao_Paulo';

const dayMonth = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: TZ });
const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TZ });

/** "16 Oct" */
export const formatDayMonth = (iso: string): string => dayMonth.format(new Date(iso));

/** "14:20" */
export const formatTime = (iso: string): string => time.format(new Date(iso));

/** "16 Oct, 14:20" */
export const formatDateTime = (iso: string): string => `${formatDayMonth(iso)}, ${formatTime(iso)}`;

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

/** Status dot color (same colors as the prototype). */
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
