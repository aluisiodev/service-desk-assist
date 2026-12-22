import { Clock } from 'lucide-react';
import type { HandoffInfo } from '@/lib/console';
import { formatDayMonth, formatTime } from '@/lib/format';

const sameDay = (a: Date, b: Date) => formatDayMonth(a.toISOString()) === formatDayMonth(b.toISOString());

/** "reply by 14:20" or "12 min late" (handoff deadline, Appendix A). */
export function HandoffDue({ handoff, now, className = '' }: { handoff: HandoffInfo; now: Date; className?: string }) {
  const due = new Date(handoff.dueAt);
  const late = due.getTime() < now.getTime();
  const when = sameDay(due, now)
    ? formatTime(handoff.dueAt)
    : `${formatDayMonth(handoff.dueAt)}, ${formatTime(handoff.dueAt)}`;
  let text = `reply by ${when}`;
  if (late) {
    const minutes = Math.round((now.getTime() - due.getTime()) / 60_000);
    text = minutes < 60 ? `${minutes} min late` : `${Math.round(minutes / 60)} h late`;
  }
  return (
    <span
      className={`inline-flex items-center gap-1 text-[12px] ${late ? 'font-semibold text-danger-text' : 'text-ink-3'} ${className}`}
    >
      <Clock className="size-3" aria-hidden="true" />
      {text}
    </span>
  );
}
