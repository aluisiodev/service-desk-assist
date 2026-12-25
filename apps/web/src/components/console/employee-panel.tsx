'use client';

import { isOpenStatus, PRIORITY_LABELS, TICKET_STATUS_LABELS, ticketNumber } from '@sda/domain';
import { CircleCheck, LoaderCircle, Mail, RefreshCw, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { TicketSummary } from '@/lib/chat';
import type { QueueItem, ResolveTicketRequest } from '@/lib/console';
import { formatDateTime, initials, PRIORITY_DOT, TICKET_STATUS_DOT, TICKET_STATUS_TEXT } from '@/lib/format';

import { useTranslator } from '../language';

export type TicketsState =
  | { readonly status: 'loading' }
  | { readonly status: 'ok'; readonly tickets: readonly TicketSummary[]; readonly canResolve: boolean }
  | { readonly status: 'error'; readonly message: string };

/** Resolves a ticket and returns what went wrong, or null. */
type OnResolve = (ticketId: string, input: ResolveTicketRequest) => Promise<string | null>;

interface Props {
  readonly conversation: QueueItem;
  readonly tickets: TicketsState;
  readonly onRetry: () => void;
  /** Only when the analyst has the conversation and the ticket system can do it. */
  readonly onResolve?: OnResolve | undefined;
  /** On smaller screens the panel opens over the conversation and has a close button. */
  readonly onClose?: () => void;
  readonly className?: string;
}

/** Side panel: who the employee is and their tickets in the service desk. */
export function EmployeePanel({ conversation: c, tickets, onRetry, onResolve, onClose, className = '' }: Props) {
  const { t, say } = useTranslator();
  const related = c.handoff?.ticketId ?? null;
  return (
    <aside
      className={`min-h-0 w-[300px] shrink-0 flex-col overflow-y-auto border-l border-rule bg-paper ${className}`}
      aria-label={t('Employee and tickets')}
    >
      <div className="flex items-start gap-3 border-b border-rule px-5 py-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-desk text-[13px] font-bold text-ink-2">
          {initials(c.employee.name)}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="truncate text-[14.5px] font-semibold text-ink">{c.employee.name}</p>
          <p className="truncate text-[12.5px] text-ink-3">{c.employee.department}</p>
          <p className="flex items-center gap-1 truncate text-[12.5px] text-ink-3">
            <Mail className="size-3 shrink-0" aria-hidden="true" />
            {c.employee.email}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Close panel')}
            className="grid size-8 place-items-center rounded-lg text-ink-3 hover:bg-desk"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="flex flex-col gap-1 border-b border-rule px-5 py-3 text-[12.5px] text-ink-3">
        <span>{t('{count}/{limit} assistant messages', { count: c.employeeMessageCount, limit: c.messageLimit })}</span>
        <span>{t('Conversation started on {when}', { when: say(formatDateTime(c.createdAt)) })}</span>
      </div>

      <section className="flex flex-col gap-2.5 px-5 py-4">
        <div className="flex items-center justify-between">
          <h2 className="text-[13px] font-semibold text-ink">
            {t('Tickets')}
            {tickets.status === 'ok' ? ` (${tickets.tickets.length})` : ''}
          </h2>
          <button
            type="button"
            onClick={onRetry}
            aria-label={t('Refresh tickets')}
            className="grid size-7 place-items-center rounded-md text-ink-3 hover:bg-desk"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
          </button>
        </div>

        {tickets.status === 'loading' && (
          <p className="flex items-center gap-2 text-[12.5px] text-ink-3">
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> {t('Checking the service desk…')}
          </p>
        )}
        {tickets.status === 'error' && (
          <p className="rounded-lg bg-danger-soft px-3 py-2 text-[12.5px] text-danger-text" role="alert">
            {tickets.message}
          </p>
        )}
        {tickets.status === 'ok' && tickets.tickets.length === 0 && (
          <p className="text-[12.5px] text-ink-3">{t('This employee has no tickets.')}</p>
        )}
        {tickets.status === 'ok' && (
          <ul className="flex flex-col gap-2">
            {tickets.tickets.map((t) => (
              <TicketRow
                key={t.id}
                ticket={t}
                related={t.id === related}
                employeeName={c.employee.name}
                onResolve={isOpenStatus(t.status) ? onResolve : undefined}
              />
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
}

function TicketRow({
  ticket,
  related,
  employeeName,
  onResolve,
}: {
  ticket: TicketSummary;
  related: boolean;
  employeeName: string;
  onResolve: OnResolve | undefined;
}) {
  const { t, say } = useTranslator();
  const [resolving, setResolving] = useState(false);
  return (
    <li
      className={`flex flex-col gap-1 rounded-xl border px-3 py-2.5 ${
        related ? 'border-violet/40 bg-violet-soft' : 'border-rule bg-paper'
      }`}
    >
      <div className="flex items-center gap-2 text-[11.5px]">
        <span className="font-data font-medium text-ink-2">{ticketNumber(ticket.id)}</span>
        <span className="flex-1" />
        <span className={`flex items-center gap-1 font-medium ${TICKET_STATUS_TEXT[ticket.status]}`}>
          <span className={`size-1.5 rounded-full ${TICKET_STATUS_DOT[ticket.status]}`} aria-hidden="true" />
          {say(TICKET_STATUS_LABELS[ticket.status])}
        </span>
      </div>
      <p className="text-[13px] font-medium leading-snug text-ink">{ticket.title}</p>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-ink-3">
        <span className="flex items-center gap-1">
          <span className={`size-1.5 rounded-full ${PRIORITY_DOT[ticket.priority]}`} aria-hidden="true" />
          {say(PRIORITY_LABELS[ticket.priority])}
        </span>
        {ticket.overdue ? (
          <span className="font-semibold text-danger-text">{t('overdue')}</span>
        ) : ticket.dueAt ? (
          <span>{t('reply by {when}', { when: say(formatDateTime(ticket.dueAt)) })}</span>
        ) : null}
      </div>
      {related && <p className="text-[11.5px] font-medium text-violet-text">{t('Related to the handoff')}</p>}
      {onResolve &&
        (resolving ? (
          <ResolveForm
            ticketId={ticket.id}
            employeeName={employeeName}
            onResolve={onResolve}
            onClose={() => setResolving(false)}
          />
        ) : (
          <button
            type="button"
            onClick={() => setResolving(true)}
            aria-label={t('Resolve {ticket}', { ticket: ticketNumber(ticket.id) })}
            className="mt-1 flex h-7 items-center gap-1.5 self-start rounded-md border border-ink/12 bg-paper px-2.5 text-[12px] font-semibold text-ink-2 shadow-field hover:bg-desk"
          >
            <CircleCheck className="size-3.5" aria-hidden="true" />
            {t('Resolve')}
          </button>
        ))}
    </li>
  );
}

/** Asks how it was solved before resolving: it is also the confirmation. */
function ResolveForm({
  ticketId,
  employeeName,
  onResolve,
  onClose,
}: {
  ticketId: string;
  employeeName: string;
  onResolve: OnResolve;
  onClose: () => void;
}) {
  const { t } = useTranslator();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One per form: trying again after a failure is the same request, not a second one.
  const [requestId] = useState(() => String(Date.now()));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const problem = await onResolve(ticketId, { requestId, ...(note.trim() ? { note: note.trim() } : {}) });
    setBusy(false);
    if (problem) setError(problem);
    else onClose();
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="mt-1 flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-[12px] text-ink-2">
        <span>{t('How was it solved? {name} sees this too.', { name: employeeName.split(' ')[0]! })}</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          maxLength={1000}
          autoFocus
          placeholder={t('Optional')}
          className="resize-none rounded-md border border-ink/12 bg-paper px-2.5 py-1.5 text-[13px] text-ink outline-none placeholder:text-ink-3 focus:border-cta"
        />
      </label>
      {error && (
        <p role="alert" className="rounded-md bg-danger-soft px-2.5 py-1.5 text-[12px] text-danger-text">
          {error}
        </p>
      )}
      <div className="flex items-center gap-1.5">
        <button
          type="submit"
          disabled={busy}
          className="flex h-7 items-center gap-1.5 rounded-md bg-cta px-2.5 text-[12px] font-semibold text-white hover:bg-cta-hover disabled:opacity-60"
        >
          {busy && <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />}
          {t('Mark as resolved')}
        </button>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="h-7 rounded-md px-2.5 text-[12px] font-medium text-ink-3 hover:bg-desk disabled:opacity-60"
        >
          {t('Cancel')}
        </button>
      </div>
    </form>
  );
}
