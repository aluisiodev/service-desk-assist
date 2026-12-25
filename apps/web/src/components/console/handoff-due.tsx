import { Clock } from 'lucide-react';
import type { HandoffInfo } from '@/lib/console';
import { formatDue } from '@/lib/format';
import { useTranslator } from '../language';

/** "reply by 14:20" or "12 min late" (handoff deadline). */
export function HandoffDue({ handoff, now, className = '' }: { handoff: HandoffInfo; now: Date; className?: string }) {
  const { t, say } = useTranslator();
  const due = new Date(handoff.dueAt);
  const late = due.getTime() < now.getTime();
  let text = t('reply by {when}', { when: say(formatDue(due, now)) });
  if (late) {
    const minutes = Math.round((now.getTime() - due.getTime()) / 60_000);
    text =
      minutes < 60
        ? t('{count} min late', { count: minutes })
        : t('{count} h late', { count: Math.round(minutes / 60) });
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
