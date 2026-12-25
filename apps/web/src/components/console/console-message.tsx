'use client';

import { ticketNumber } from '@sda/domain';
import { CircleCheck, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ChatMessage } from '@/lib/chat';
import { formatTime, initials } from '@/lib/format';
import { useTranslator } from '../language';
import { MessageItem } from '../chat/message-item';

/** Saves a reply to a ticket and returns what went wrong, or null. */
export type OnSaveReply = (messageId: string, ticketId: string) => Promise<string | null>;

type OpenTickets = readonly { readonly id: string; readonly title: string | null }[];

const bubbleText = 'whitespace-pre-wrap break-words text-[14.5px] leading-normal';
const noop = () => {};

/**
 * Message as seen by the analyst. The perspective is the support side: the employee speaks
 * on the left and the team (the analyst) on the right. The agent's replies use the same
 * component as the chat, with read-only cards and the "why?" available.
 */
export function ConsoleMessage({
  message: m,
  viewerName,
  expandTraces,
  savedTo,
  openTickets,
  suggestedTicket,
  onSave,
}: {
  message: ChatMessage;
  viewerName: string;
  expandTraces: boolean;
  /** Ticket that has this reply, if any. */
  savedTo: string | undefined;
  openTickets: OpenTickets;
  suggestedTicket: string | null;
  onSave: OnSaveReply;
}) {
  const { t } = useTranslator();
  if (m.role === 'employee') {
    return (
      <div className="flex flex-col gap-1.5">
        <p className="flex items-center gap-2 text-[12.5px]">
          <span className="grid size-5 place-items-center rounded-full bg-desk text-[10px] font-bold text-ink-2">
            {initials(m.authorName ?? 'E')}
          </span>
          <span className="font-semibold text-ink">{m.authorName ?? t('Employee')}</span>
          <span className="text-ink-3">{formatTime(m.createdAt)}</span>
        </p>
        <p
          className={`${bubbleText} w-fit max-w-[600px] rounded-[4px_12px_12px_12px] bg-ink px-4 py-[11px] text-white`}
        >
          {m.text}
        </p>
      </div>
    );
  }

  if (m.role === 'analyst') {
    const mine = m.authorName === viewerName;
    return (
      <div className="flex flex-col items-end gap-1.5">
        <p className="flex items-center gap-2 text-[12.5px]">
          <span className="text-ink-3">
            {mine ? t('you') : t('analyst')} · {formatTime(m.createdAt)}
          </span>
          <span className="font-semibold text-ink">{m.authorName}</span>
          <span className="grid size-5 place-items-center rounded-full bg-violet-soft text-[10px] font-bold text-violet-text">
            {initials(m.authorName ?? 'A')}
          </span>
        </p>
        <p
          className={`${bubbleText} w-fit max-w-[600px] rounded-[12px_4px_12px_12px] border border-violet/30 bg-violet-soft px-4 py-3 text-ink`}
        >
          {m.text}
        </p>
        {savedTo ? (
          <p className="flex items-center gap-1 text-[12px] text-ink-3">
            <CircleCheck className="size-3.5 text-success-text" aria-hidden="true" />
            {t('Saved to {ticket}', { ticket: ticketNumber(savedTo) })}
          </p>
        ) : (
          mine &&
          openTickets.length > 0 && (
            <OnlyInChat
              tickets={openTickets}
              suggested={suggestedTicket}
              onSave={(ticketId) => onSave(m.id, ticketId)}
            />
          )
        )}
      </div>
    );
  }

  // Agent and system notices: same as the employee's chat, with no interaction.
  return <MessageItem message={m} isLast={false} onSend={noop} expandTraces={expandTraces} />;
}

/** A reply that no ticket has: says so and lets the analyst save it now. */
function OnlyInChat({
  tickets,
  suggested,
  onSave,
}: {
  tickets: OpenTickets;
  suggested: string | null;
  onSave: (ticketId: string) => Promise<string | null>;
}) {
  const { t } = useTranslator();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState(suggested ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // Under the last reply, the form opens below the visible part of the conversation.
  useEffect(() => {
    if (open) formRef.current?.scrollIntoView({ block: 'nearest' });
  }, [open]);

  if (!open) {
    return (
      <p className="flex items-center gap-1.5 text-[12px] text-ink-3">
        {t('Only in the chat')}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="font-medium text-primary-text underline-offset-2 hover:underline"
        >
          {t('Save to a ticket')}
        </button>
      </p>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(await onSave(chosen));
    setBusy(false);
  };
  return (
    <form
      ref={formRef}
      onSubmit={(e) => void submit(e)}
      className="flex max-w-full flex-col items-end gap-1 text-[12px] text-ink-3"
    >
      <div className="flex max-w-full items-center gap-1.5">
        <select
          aria-label={t('Ticket for this reply')}
          value={chosen}
          onChange={(e) => setChosen(e.target.value)}
          required
          autoFocus
          className="h-7 min-w-0 max-w-[300px] truncate rounded-md border border-ink/12 bg-paper px-1.5 text-[12px] font-medium text-ink-2"
        >
          <option value="" disabled>
            {t('choose a ticket')}
          </option>
          {tickets.map(({ id, title }) => (
            <option key={id} value={id}>
              {title ? `${ticketNumber(id)} · ${title}` : ticketNumber(id)}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={busy || chosen === ''}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-cta px-2.5 font-semibold text-white hover:bg-cta-hover disabled:opacity-60"
        >
          {busy && <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />}
          {t('Save')}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          disabled={busy}
          className="h-7 shrink-0 rounded-md px-2 font-medium hover:bg-desk disabled:opacity-60"
        >
          {t('Cancel')}
        </button>
      </div>
      {error ? (
        <span role="alert" className="text-danger-text">
          {error}
        </span>
      ) : (
        <span>{t('Counts as a support reply for the deadline, from now.')}</span>
      )}
    </form>
  );
}
