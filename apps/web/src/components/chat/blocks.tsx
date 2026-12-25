'use client';

import { CATEGORY_LABELS, IMPACT_LABELS, PRIORITY_LABELS, TICKET_STATUS_LABELS, ticketNumber } from '@sda/domain';
import { BookOpen, LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import type { DraftView, MessageBlock, QuickReply, TicketSummary } from '@/lib/chat';
import {
  formatDateTime,
  formatDayMonth,
  formatRelative,
  PRIORITY_DOT,
  TICKET_STATUS_DOT,
  TICKET_STATUS_TEXT,
} from '@/lib/format';

import type { ScreenLabel } from '@/lib/i18n';
import { useTranslator } from '../language';
import { useChatActions } from './chat-actions';

const cardClass = 'overflow-hidden rounded-2xl border border-ink/9 bg-paper shadow-card';

interface BlockProps {
  readonly block: MessageBlock;
  /** Only the agent's last message accepts clicks (options and selection). */
  readonly interactive: boolean;
  readonly onSend: (text: string) => void;
}

export function Block({ block, interactive, onSend }: BlockProps) {
  switch (block.type) {
    case 'ticket_list':
      return <TicketSelector tickets={block.tickets} interactive={interactive && block.selectable} onSend={onSend} />;
    case 'ticket_card':
      return <TicketCard ticket={block.ticket} />;
    case 'article':
      return <ArticleCard title={block.title} body={block.body} />;
    case 'ticket_draft':
      return <DraftCard draft={block.draft} />;
    case 'quick_replies':
      return null; // rendered inside the bubble (see QuickReplies)
  }
}

export function QuickReplies({
  options,
  question,
  interactive,
  onSend,
}: {
  options: readonly QuickReply[];
  question?: string | undefined;
  interactive: boolean;
  onSend: (text: string) => void;
}) {
  const { t, say } = useTranslator();
  const numbered = options.length > 1;
  return (
    <div className="flex flex-col gap-3">
      {question && <p className="text-[14.5px] font-semibold text-ink">{question}</p>}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('Quick replies')}>
        {options.map((o, i) => (
          <button
            key={o.label}
            type="button"
            disabled={!interactive}
            onClick={() => onSend(say(o.value ?? o.label))}
            className="group flex items-center gap-[7px] rounded-lg border border-rule bg-paper px-3 py-[7px] text-[13.5px] font-medium text-ink transition-colors enabled:hover:border-primary enabled:hover:bg-primary-soft enabled:hover:text-primary-text disabled:cursor-default disabled:opacity-60"
          >
            {numbered && interactive && (
              <kbd className="grid size-4 place-items-center rounded-md bg-desk font-ui text-[12.5px] font-normal text-ink-3">
                {i + 1}
              </kbd>
            )}
            {say(o.label)}
          </button>
        ))}
      </div>
    </div>
  );
}

function TicketSelector({
  tickets,
  interactive,
  onSend,
}: {
  tickets: readonly TicketSummary[];
  interactive: boolean;
  onSend: (text: string) => void;
}) {
  const { t, say } = useTranslator();
  return (
    <ul className={cardClass} aria-label={t('Your tickets')}>
      {tickets.map((ticket, i) => (
        <li key={ticket.id} className={i > 0 ? 'border-t border-rule' : ''}>
          <button
            type="button"
            disabled={!interactive}
            onClick={() => onSend(`${ticketNumber(ticket.id)} · ${ticket.title}`)}
            className="flex min-h-[46px] w-full items-center gap-3.5 px-4 py-2 text-left transition-colors enabled:hover:bg-cta/[0.04] disabled:cursor-default"
          >
            <span className="size-4 shrink-0 rounded-full border-[1.5px] border-ink/20 bg-paper" aria-hidden="true" />
            <span className="w-[74px] shrink-0 text-[12.5px] font-medium text-ink-3">{ticketNumber(ticket.id)}</span>
            <span className="min-w-0 flex-1 truncate text-[14.5px] font-medium text-ink">{ticket.title}</span>
            <span className="hidden items-center gap-1.5 text-[12.5px] text-ink-3 sm:flex">
              <span
                className={`size-1.5 rounded-full ${ticket.overdue ? 'bg-danger' : TICKET_STATUS_DOT[ticket.status]}`}
              />
              {ticket.overdue ? t('Overdue') : say(TICKET_STATUS_LABELS[ticket.status])}
            </span>
            <span className="w-11 shrink-0 text-right text-[12.5px] text-ink-3">
              {say(formatDayMonth(ticket.createdAt))}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function TicketCard({ ticket }: { ticket: TicketSummary }) {
  const { t, say } = useTranslator();
  return (
    <article className={cardClass} aria-label={t('Ticket {ticket}', { ticket: ticketNumber(ticket.id) })}>
      <div className="flex flex-col gap-1.5 px-[18px] pb-3.5 pt-4">
        <div className="flex items-center gap-2 pb-0.5 text-[12.5px] text-ink-3">
          <span className="font-medium">{t('Ticket')}</span>
          <span className="size-[3px] rounded-full bg-rule" />
          <span>{ticketNumber(ticket.id)}</span>
          <span className="flex-1" />
          <span className={`flex items-center gap-1.5 font-medium ${TICKET_STATUS_TEXT[ticket.status]}`}>
            <span className={`size-1.5 rounded-full ${TICKET_STATUS_DOT[ticket.status]}`} />
            {say(TICKET_STATUS_LABELS[ticket.status])}
          </span>
        </div>
        <h3 className="text-lg font-semibold leading-tight tracking-[-0.2px] text-ink">{ticket.title}</h3>
        <p className="text-[13.5px] leading-normal text-ink-2">{ticket.description}</p>
      </div>
      <dl className="mx-[18px] mb-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-rule pt-3 sm:grid-cols-4">
        <Field label={t('Category')}>{say(CATEGORY_LABELS[ticket.category])}</Field>
        <Field label={t('Priority')}>
          <span className="flex items-center gap-1.5">
            <span className={`size-1.5 rounded-full ${PRIORITY_DOT[ticket.priority]}`} />
            {say(PRIORITY_LABELS[ticket.priority])}
          </span>
        </Field>
        <Field label={t('Opened on')}>{say(formatDateTime(ticket.createdAt))}</Field>
        <Field label={t('Last update')}>
          <span className={ticket.overdue ? 'text-warning-text' : ''}>{say(formatRelative(ticket.updatedAt))}</span>
          {ticket.overdue ? (
            <span className="text-[13.5px] font-normal text-ink-3"> · {t('overdue')}</span>
          ) : ticket.dueAt ? (
            <span className="block text-[12.5px] font-normal text-ink-3">
              {t('reply by {when}', { when: say(formatDateTime(ticket.dueAt)) })}
            </span>
          ) : null}
        </Field>
      </dl>
    </article>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-[12.5px] text-ink-3">{label}</dt>
      <dd className="text-[14.5px] font-medium text-ink">{children}</dd>
    </div>
  );
}

function ArticleCard({ title, body }: { title: string; body: string }) {
  const { t } = useTranslator();
  return (
    <article className={`${cardClass} px-[18px] py-4`}>
      <p className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-medium text-ink-3">
        <BookOpen className="size-3.5" aria-hidden="true" /> {t('Help center')}
      </p>
      <h3 className="text-[15.5px] font-semibold text-ink">{title}</h3>
      <p className="mt-1 text-[13.5px] leading-normal text-ink-2">{body}</p>
    </article>
  );
}

const DRAFT_STATE: Record<DraftView['status'], { label: ScreenLabel; dot: string; text: string }> = {
  pending: { label: 'Waiting for confirmation', dot: 'bg-warning', text: 'text-warning-text' },
  confirmed: { label: 'Confirmed', dot: 'bg-success', text: 'text-success-text' },
  cancelled: { label: 'Canceled', dot: 'bg-ink-3/40', text: 'text-ink-3' },
  superseded: { label: 'Replaced by another draft', dot: 'bg-ink-3/40', text: 'text-ink-3' },
};

/** Draft card: nothing is saved to the service desk before "Confirm". */
function DraftCard({ draft }: { draft: DraftView }) {
  const { draftAction, editDraft, busy, readOnly } = useChatActions();
  const { t, say } = useTranslator();
  const state = DRAFT_STATE[draft.status];
  const pending = draft.status === 'pending';
  const kind =
    draft.kind === 'create' ? t('New ticket') : draft.kind === 'comment' ? t('Add information') : t('Reopen ticket');

  return (
    <article
      className={`${cardClass} ${pending ? '' : 'opacity-80'}`}
      aria-label={t('Draft {draft}', { draft: draft.id })}
    >
      <div className="flex flex-col gap-1.5 px-[18px] pb-3.5 pt-4">
        <div className="flex items-center gap-2 pb-0.5 text-[12.5px] text-ink-3">
          <span className="font-medium">{kind}</span>
          <span className="size-[3px] rounded-full bg-rule" />
          <span>{t('Draft {draft}', { draft: draft.id })}</span>
          <span className="flex-1" />
          <span className={`flex items-center gap-1.5 font-medium ${state.text}`}>
            <span className={`size-1.5 rounded-full ${state.dot}`} />
            {t(state.label)}
            {draft.status === 'confirmed' && draft.ticketId ? ` · ${ticketNumber(draft.ticketId)}` : ''}
          </span>
        </div>
        {draft.kind === 'create' ? (
          <>
            <h3 className="text-lg font-semibold leading-tight tracking-[-0.2px] text-ink">{draft.data.title}</h3>
            {pending && <p className="text-[13.5px] leading-normal text-ink-2">{draft.data.description}</p>}
          </>
        ) : (
          <>
            <h3 className="text-lg font-semibold leading-tight tracking-[-0.2px] text-ink">
              {ticketNumber(draft.data.ticketId)} · {draft.data.ticketTitle}
            </h3>
            <p className="border-l-2 border-rule pl-3 text-[13.5px] leading-normal text-ink-2">{draft.data.text}</p>
          </>
        )}
      </div>

      {/* Once confirmed/canceled, the card is compact (the ticket shows up right below). */}
      {draft.kind === 'create' && pending && (
        <dl className="mx-[18px] mb-4 grid grid-cols-1 gap-x-6 gap-y-3 border-t border-rule pt-3 sm:grid-cols-3">
          <Field label={t('Category')}>
            {say(CATEGORY_LABELS[draft.data.category])}{' '}
            <span className="font-normal text-ink-3">· {draft.data.type}</span>
          </Field>
          <Field label={t('Priority')}>
            <span className="flex flex-wrap items-center gap-1.5" title={say(draft.data.priorityReason)}>
              <span className={`size-1.5 rounded-full ${PRIORITY_DOT[draft.data.priority]}`} />
              {say(PRIORITY_LABELS[draft.data.priority])}
              <span className="text-[13.5px] font-normal text-ink-3">
                · {t('reply by {when}', { when: say(formatDateTime(draft.data.dueAt)) })}
              </span>
            </span>
          </Field>
          <Field label={t('Affected')}>{say(IMPACT_LABELS[draft.data.impact])}</Field>
        </dl>
      )}

      {pending && readOnly && (
        <p className="border-t border-rule bg-desk px-[18px] py-2.5 text-[12.5px] text-ink-3">
          {t('Waiting for the employee to confirm. Nothing has been saved to the service desk yet.')}
        </p>
      )}
      {pending && !readOnly && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-rule bg-desk py-2 pl-2 pr-3.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => draftAction(draft.id, 'confirm')}
            className="flex h-9 items-center gap-2 rounded-lg bg-cta pl-3.5 pr-2.5 text-[13.5px] font-semibold text-white hover:bg-cta-hover disabled:opacity-60"
          >
            {busy ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : null}
            {t('Confirm')}
            <kbd className="rounded-md bg-white/15 px-[5px] py-px font-ui text-[11.5px] font-normal text-white/80">
              Ctrl ↵
            </kbd>
          </button>
          {draft.kind === 'create' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => editDraft(draft.id)}
              className="flex h-9 items-center rounded-lg border border-ink/12 bg-paper px-3.5 text-[13.5px] font-medium text-ink shadow-field hover:bg-desk disabled:opacity-60"
            >
              {t('Edit')}
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => draftAction(draft.id, 'cancel')}
            className="flex h-9 items-center rounded-lg px-3.5 text-[13.5px] font-medium text-ink-2 hover:bg-paper disabled:opacity-60"
          >
            {t('Cancel')}
          </button>
        </div>
      )}
    </article>
  );
}
