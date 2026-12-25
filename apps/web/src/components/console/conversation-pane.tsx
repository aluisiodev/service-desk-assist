'use client';

import { HANDOFF_REASON_LABELS, ticketNumber } from '@sda/domain';
import {
  ArrowLeft,
  Bot,
  CircleCheck,
  Hand,
  ListTree,
  LoaderCircle,
  PanelRight,
  SendHorizontal,
  Sparkles,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { ChatMessage, TicketSummary } from '@/lib/chat';
import {
  allowedActions,
  leftNothingInTicket,
  queueBadge,
  replyTicket,
  replyTicketOptions,
  type ConsoleAction,
  type QueueItem,
  type Viewer,
} from '@/lib/console';
import { formatTime, initials } from '@/lib/format';
import { ChatActionsContext, type ChatActions } from '../chat/chat-actions';
import { useTranslator } from '../language';
import { StatusBadge } from './badge';
import { ConsoleMessage, type OnSaveReply } from './console-message';
import { HandoffDue } from './handoff-due';

interface Props {
  readonly conversation: QueueItem;
  readonly messages: readonly ChatMessage[];
  /** Analyst replies that are in a ticket: message → ticket. */
  readonly savedReplies: Readonly<Record<string, string>>;
  /** Tickets of the employee; null while they are not loaded. */
  readonly tickets: readonly TicketSummary[] | null;
  readonly viewer: Viewer & { readonly name: string };
  readonly now: Date;
  readonly busy: ConsoleAction | 'reply' | null;
  readonly error: string | null;
  readonly onAction: (action: ConsoleAction) => void;
  readonly onReply: (text: string, ticketId: string | null) => Promise<boolean>;
  readonly onSaveReply: OnSaveReply;
  readonly onBack: () => void;
  readonly onTogglePanel: () => void;
}

/** The analyst only sees the cards: the draft confirmation buttons belong to the employee. */
const READ_ONLY_ACTIONS: ChatActions = {
  send: () => {},
  draftAction: () => {},
  editDraft: () => {},
  busy: false,
  readOnly: true,
};

/** Full conversation, with the handoff summary, the agent's decisions and the actions. */
export function ConversationPane({
  conversation: c,
  messages,
  savedReplies,
  tickets,
  viewer,
  now,
  busy,
  error,
  onAction,
  onReply,
  onSaveReply,
  onBack,
  onTogglePanel,
}: Props) {
  const { t } = useTranslator();
  const [expandTraces, setExpandTraces] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const allowed = allowedActions(c, viewer);
  const pinnedSummary = c.handoff !== null && (c.status === 'waiting_analyst' || c.status === 'with_analyst');

  const openTickets = replyTicketOptions(c, tickets, undefined);
  const nothingSaved = leftNothingInTicket(messages, savedReplies, viewer.name, openTickets.length);

  // The reply box takes some of the space when the analyst takes the conversation and when the tickets arrive.
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [c.id, messages.length, c.status, openTickets.length]);

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      aria-label={t('Conversation with {name}', { name: c.employee.name })}
    >
      <header className="flex min-h-16 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-rule px-4 py-2.5 sm:px-6">
        <button
          type="button"
          onClick={onBack}
          aria-label={t('Back to the queue')}
          className="grid size-8 place-items-center rounded-lg text-ink-3 hover:bg-desk lg:hidden"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
        </button>
        <span className="hidden size-9 shrink-0 place-items-center rounded-full bg-desk text-[12px] font-bold text-ink-2 sm:grid">
          {initials(c.employee.name)}
        </span>
        <div className="flex min-w-0 flex-col">
          <h2 className="truncate text-[15px] font-semibold text-ink">{c.employee.name}</h2>
          <p className="truncate text-[12px] text-ink-3">{c.employee.department}</p>
        </div>
        <StatusBadge badge={queueBadge(c, viewer)} size="md" />
        <span className="flex-1" />
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setExpandTraces((v) => !v)}
            aria-pressed={expandTraces}
            aria-label={t('Decisions')}
            title={t('Open the decision record of every agent reply')}
            className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium ${
              expandTraces ? 'bg-primary-soft text-primary-text' : 'text-ink-2 hover:bg-desk'
            }`}
          >
            <ListTree className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{t('Decisions')}</span>
          </button>
          <button
            type="button"
            onClick={onTogglePanel}
            aria-label={t('Tickets')}
            title={t('Employee and tickets')}
            className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium text-ink-2 hover:bg-desk min-[1360px]:hidden"
          >
            <PanelRight className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{t('Tickets')}</span>
          </button>
          {allowed.return && (
            <ActionButton
              label={t('Hand back to agent')}
              icon={<Bot className="size-3.5" aria-hidden="true" />}
              busy={busy === 'return'}
              disabled={busy !== null}
              onClick={() => onAction('return')}
            />
          )}
          {allowed.close && (
            <ActionButton
              label={t('Close')}
              icon={<CircleCheck className="size-3.5" aria-hidden="true" />}
              busy={busy === 'close'}
              disabled={busy !== null}
              onClick={() => onAction('close')}
            />
          )}
          {allowed.assume && (
            <ActionButton
              primary
              label={t('Take')}
              icon={<Hand className="size-3.5" aria-hidden="true" />}
              busy={busy === 'assume'}
              disabled={busy !== null}
              onClick={() => onAction('assume')}
            />
          )}
        </div>
      </header>

      {/* While being handled, the summary stays pinned at the top; afterwards, it becomes part of the history. */}
      {pinnedSummary && (
        <div className="shrink-0 border-b border-rule bg-paper px-4 py-3 sm:px-6">
          <div className="mx-auto w-full max-w-[860px]">
            <HandoffSummary conversation={c} now={now} pinned />
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto bg-desk/40">
        <div className="mx-auto flex w-full max-w-[860px] flex-col gap-5 px-4 py-6 sm:px-8">
          {c.handoff && c.status === 'closed' && <HandoffSummary conversation={c} now={now} />}
          <ChatActionsContext.Provider value={READ_ONLY_ACTIONS}>
            {messages.map((m) => (
              <ConsoleMessage
                key={m.id}
                message={m}
                viewerName={viewer.name}
                expandTraces={expandTraces}
                savedTo={savedReplies[m.id]}
                openTickets={openTickets}
                suggestedTicket={replyTicket(c, openTickets, undefined)}
                onSave={onSaveReply}
              />
            ))}
          </ChatActionsContext.Provider>
          <div ref={endRef} />
        </div>
      </div>

      <Composer
        // What was written and the chosen ticket belong to one conversation.
        key={c.id}
        conversation={c}
        tickets={tickets}
        viewer={viewer}
        allowedReply={allowed.reply}
        nothingSaved={nothingSaved}
        busy={busy}
        error={error}
        onReply={onReply}
      />
    </section>
  );
}

function ActionButton({
  label,
  icon,
  busy,
  disabled,
  primary = false,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  busy: boolean;
  disabled: boolean;
  primary?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-semibold disabled:opacity-60 ${
        primary
          ? 'bg-cta text-white shadow-cta hover:bg-cta-hover'
          : 'border border-ink/12 bg-paper text-ink-2 shadow-field hover:bg-desk'
      }`}
    >
      {busy ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : icon}
      {label}
    </button>
  );
}

/** What the agent passed on to the analyst, so nobody has to ask everything again. */
function HandoffSummary({
  conversation: c,
  now,
  pinned = false,
}: {
  conversation: QueueItem;
  now: Date;
  pinned?: boolean;
}) {
  const { t, say, sayEach } = useTranslator();
  const h = c.handoff!;
  const [expanded, setExpanded] = useState(false);
  const long = h.summary.length > 180;
  return (
    <article
      className={`flex flex-col gap-2 ${
        pinned ? '' : 'rounded-2xl border border-violet/30 bg-paper px-[18px] py-4 shadow-card'
      }`}
      aria-label={t('Handoff summary')}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-3">
        <Sparkles className="size-3.5 text-violet-text" aria-hidden="true" />
        <span className="font-semibold text-violet-text">{t('Handoff summary')}</span>
        <span className="size-[3px] rounded-full bg-rule" />
        <span>{t('{group} support', { group: h.group })}</span>
        <span className="size-[3px] rounded-full bg-rule" />
        <span>{t('at {time}', { time: formatTime(h.at) })}</span>
        {c.status === 'waiting_analyst' && (
          <>
            <span className="size-[3px] rounded-full bg-rule" />
            <HandoffDue handoff={h} now={now} />
          </>
        )}
      </div>
      <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-1.5 text-[13px]">
        <dt className="text-ink-3">{t('Reason')}</dt>
        <dd className="font-medium text-ink">
          {say(HANDOFF_REASON_LABELS[h.reason])}
          {h.confidence !== null && h.reason === 'low_confidence' && (
            <span className="font-normal text-ink-3">
              {' '}
              · {t('confidence {percent}', { percent: `${Math.round(h.confidence * 100)}%` })}
            </span>
          )}
        </dd>
        {h.ticketId && (
          <>
            <dt className="text-ink-3">{t('Ticket')}</dt>
            <dd className="font-data text-[12.5px] font-medium text-ink">{ticketNumber(h.ticketId)}</dd>
          </>
        )}
        <dt className="text-ink-3">{t('Case')}</dt>
        <dd className="leading-normal text-ink-2">
          <span className={`whitespace-pre-wrap ${pinned && long && !expanded ? 'line-clamp-2' : ''}`}>
            {sayEach(h.summary)}
          </span>
          {pinned && long && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="mt-0.5 text-[12.5px] font-medium text-primary-text hover:underline"
            >
              {expanded ? t('see less') : t('see full summary')}
            </button>
          )}
        </dd>
      </dl>
    </article>
  );
}

function Composer({
  conversation: c,
  tickets,
  viewer,
  allowedReply,
  nothingSaved,
  busy,
  error,
  onReply,
}: {
  conversation: QueueItem;
  tickets: readonly TicketSummary[] | null;
  viewer: Viewer & { readonly name: string };
  allowedReply: boolean;
  nothingSaved: boolean;
  busy: ConsoleAction | 'reply' | null;
  error: string | null;
  onReply: (text: string, ticketId: string | null) => Promise<boolean>;
}) {
  const [text, setText] = useState('');
  const { t } = useTranslator();
  const [chosen, setChosen] = useState<string>();
  /**
   * Off for every new reply. An update counts as a support reply for the deadline of the ticket,
   * so "one moment" must not become one by accident.
   */
  const [isUpdate, setIsUpdate] = useState(false);
  const options = replyTicketOptions(c, tickets, chosen);
  const ticketId = replyTicket(c, options, chosen);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // After taking it, the cursor goes straight to the reply field.
  useEffect(() => {
    if (allowedReply) inputRef.current?.focus();
  }, [allowedReply, c.id]);

  const submit = async () => {
    const value = text.trim();
    if (!value || busy) return;
    if (!(await onReply(value, isUpdate ? ticketId : null))) return;
    setText('');
    setIsUpdate(false);
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  };

  const notice =
    c.status === 'closed'
      ? t('Conversation closed.')
      : c.status === 'waiting_analyst'
        ? t('Take the conversation to reply. In the meantime, Service-desk assist stays paused.')
        : c.status === 'agent'
          ? t('Service-desk assist is handling it. Take it to talk directly to the employee.')
          : c.assignedAnalystId !== viewer.id
            ? c.assignedAnalystName
              ? t('{name} is handling this conversation.', { name: c.assignedAnalystName })
              : t('Another analyst is handling this conversation.')
            : null;

  return (
    <div className="mx-auto flex w-full max-w-[860px] shrink-0 flex-col gap-1.5 px-4 pb-4 pt-2.5 sm:px-8">
      {error && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3.5 py-2 text-[13px] text-danger-text">
          {error}
        </p>
      )}
      {allowedReply ? (
        <>
          <form
            onSubmit={onSubmit}
            className="flex min-h-12 items-end gap-2 rounded-xl border border-ink/12 bg-paper py-1.5 pl-4 pr-1.5 focus-within:border-cta"
          >
            <label htmlFor="analyst-composer" className="sr-only">
              {t('Reply to {name}', { name: c.employee.name })}
            </label>
            <textarea
              id="analyst-composer"
              ref={inputRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
              rows={1}
              maxLength={2000}
              placeholder={t('Reply to {name}…', { name: c.employee.name.split(' ')[0]! })}
              className="max-h-40 min-h-9 flex-1 resize-none bg-transparent py-2 text-[14.5px] text-ink outline-none placeholder:text-ink-3 focus-visible:outline-none"
            />
            <button
              type="submit"
              disabled={busy !== null || text.trim() === ''}
              className="flex h-9 shrink-0 items-center gap-1.5 rounded-md bg-cta px-3 text-[13.5px] font-semibold text-white hover:bg-cta-hover disabled:opacity-50"
            >
              {busy === 'reply' ? (
                <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <SendHorizontal className="size-3.5" aria-hidden="true" />
              )}
              {t('Send')}
            </button>
          </form>
          {options.length > 0 && (
            <div className="flex flex-col gap-1 text-[12.5px] text-ink-3">
              <div className="flex min-w-0 items-center gap-2">
                <label className="flex shrink-0 items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={isUpdate && ticketId !== null}
                    disabled={ticketId === null}
                    onChange={(e) => setIsUpdate(e.target.checked)}
                    className="size-3.5 accent-cta"
                  />
                  {t('Save as an update of')}
                </label>
                <select
                  aria-label={t('Ticket to update')}
                  value={ticketId ?? ''}
                  onChange={(e) => setChosen(e.target.value)}
                  className="h-7 min-w-0 max-w-[340px] flex-1 truncate rounded-md border border-ink/12 bg-paper px-1.5 text-[12.5px] font-medium text-ink-2"
                >
                  {ticketId === null && <option value="">{t('choose a ticket')}</option>}
                  {options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.title ? `${ticketNumber(o.id)} · ${o.title}` : ticketNumber(o.id)}
                    </option>
                  ))}
                </select>
              </div>
              {isUpdate && ticketId !== null && <span>{t('Counts as a support reply for the deadline.')}</span>}
            </div>
          )}
        </>
      ) : (
        notice && (
          <div className="flex min-h-12 flex-wrap items-center gap-3 rounded-xl border border-dashed border-ink/15 bg-paper px-4 py-2 text-[13px] text-ink-3">
            <span className="flex-1">
              {notice}
              {nothingSaved && (
                <span className="font-medium text-warning-text">
                  {' '}
                  {t('None of your replies is in a ticket. You can still save one above.')}
                </span>
              )}
            </span>
          </div>
        )
      )}
    </div>
  );
}
