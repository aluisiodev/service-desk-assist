'use client';

import { MessagesSquare } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage } from '@/lib/chat';
import { ChatApiError } from '@/lib/chat-api';
import {
  allowedActions,
  matchesFilter,
  type ConsoleAction,
  type ConsoleSnapshot,
  type QueueFilter,
  type QueueItem,
  type ResolveTicketRequest,
  type Viewer,
} from '@/lib/console';
import {
  fetchConversation,
  fetchEmployeeTickets,
  fetchQueue,
  resolveTicket,
  runConsoleAction,
  saveReply,
  sendAnalystMessage,
} from '@/lib/console-api';
import type { Translator } from '@/lib/i18n';
import { useTranslator } from '../language';
import { ConversationPane } from './conversation-pane';
import { EmployeePanel, type TicketsState } from './employee-panel';
import { QueuePane } from './queue-pane';

/** The queue and the open conversation refresh by themselves (polling, as in the chat). */
const QUEUE_POLL_MS = 5_000;
const CONVERSATION_POLL_MS = 3_000;
const TICKETS_POLL_MS = 30_000;

const FILTER_KEY = 'sda.console.filter';

function mergeMessages(current: readonly ChatMessage[], incoming: readonly ChatMessage[]): ChatMessage[] {
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

const messageOf = (err: unknown, say: Translator['say'], fallback: string) =>
  err instanceof ChatApiError ? say(err.message) : fallback;

interface Props {
  readonly initialItems: readonly QueueItem[];
  readonly initialSnapshot: ConsoleSnapshot | null;
  readonly viewer: Viewer & { readonly name: string };
  /** Server time at render (avoids an "N min ago" mismatch on hydration). */
  readonly serverNow: string;
}

export function ConsoleView({ initialItems, initialSnapshot, viewer, serverNow }: Props) {
  const { t, say } = useTranslator();
  const [items, setItems] = useState<readonly QueueItem[]>(initialItems);
  const [filter, setFilter] = useState<QueueFilter>(() =>
    initialItems.some((i) => matchesFilter(i, 'for_you', viewer)) ? 'for_you' : 'all',
  );
  const [selectedId, setSelectedId] = useState<string | null>(initialSnapshot?.conversation.id ?? null);
  const [conversation, setConversation] = useState<QueueItem | null>(initialSnapshot?.conversation ?? null);
  const [messages, setMessages] = useState<ChatMessage[]>(initialSnapshot?.messages ?? []);
  const [savedReplies, setSavedReplies] = useState(initialSnapshot?.savedReplies ?? {});
  const [tickets, setTickets] = useState<TicketsState>({ status: 'loading' });
  const [busy, setBusy] = useState<ConsoleAction | 'reply' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [now, setNow] = useState(() => new Date(serverNow));

  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const lastSeq = messages.at(-1)?.seq ?? 0;

  // The chosen filter is remembered in this browser (convenience; safe to fail).
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(FILTER_KEY) as QueueFilter | null;
      if (saved && ['all', 'for_you', 'with_agent', 'mine'].includes(saved)) setFilter(saved);
    } catch {
      // storage unavailable
    }
  }, []);
  const chooseFilter = (f: QueueFilter) => {
    setFilter(f);
    try {
      window.localStorage.setItem(FILTER_KEY, f);
    } catch {
      // storage unavailable
    }
  };

  const refreshQueue = useCallback(async () => {
    try {
      const queue = await fetchQueue();
      setItems(queue.items);
      setNow(new Date());
    } catch {
      // Silent polling: the next attempt covers short outages.
    }
  }, []);

  useEffect(() => {
    const timer = setInterval(() => void refreshQueue(), QUEUE_POLL_MS);
    return () => clearInterval(timer);
  }, [refreshQueue]);

  // New messages in the open conversation (employee writing, another analyst taking it…).
  useEffect(() => {
    if (!selectedId || busy) return undefined;
    const timer = setInterval(async () => {
      try {
        const snap = await fetchConversation(selectedId, lastSeq);
        if (selectedRef.current !== selectedId) return;
        setConversation(snap.conversation);
        if (snap.messages.length) setMessages((cur) => mergeMessages(cur, snap.messages));
        // Merged, because this answer may be older than a reply that was just saved.
        setSavedReplies((cur) => ({ ...cur, ...snap.savedReplies }));
      } catch {
        // silent
      }
    }, CONVERSATION_POLL_MS);
    return () => clearInterval(timer);
  }, [selectedId, lastSeq, busy]);

  const loadTickets = useCallback(
    async (id: string, quiet = false) => {
      if (!quiet) setTickets({ status: 'loading' });
      try {
        const loaded = await fetchEmployeeTickets(id);
        if (selectedRef.current === id) setTickets({ status: 'ok', ...loaded });
      } catch (err) {
        if (selectedRef.current === id && !quiet) {
          setTickets({ status: 'error', message: messageOf(err, say, t('Could not load the tickets.')) });
        }
      }
    },
    [say, t],
  );

  useEffect(() => {
    if (!selectedId) return undefined;
    void loadTickets(selectedId);
    const timer = setInterval(() => void loadTickets(selectedId, true), TICKETS_POLL_MS);
    return () => clearInterval(timer);
  }, [selectedId, loadTickets]);

  // The tab title shows how many conversations are waiting for the analyst's group.
  const waitingForMe = useMemo(() => items.filter((i) => matchesFilter(i, 'for_you', viewer)).length, [items, viewer]);
  useEffect(() => {
    document.title = `${waitingForMe > 0 ? `(${waitingForMe}) ` : ''}${t('Analyst console')} · Service-desk assist`;
  }, [waitingForMe, t]);

  const select = useCallback(
    async (id: string) => {
      setError(null);
      setPanelOpen(false);
      setSelectedId(id);
      window.history.replaceState(null, '', `/console/${encodeURIComponent(id)}`);
      const fromQueue = items.find((i) => i.id === id);
      if (fromQueue) setConversation(fromQueue);
      setMessages([]);
      setSavedReplies({});
      try {
        const snap = await fetchConversation(id);
        if (selectedRef.current !== id) return;
        setConversation(snap.conversation);
        setMessages(snap.messages);
        setSavedReplies(snap.savedReplies);
      } catch (err) {
        setError(messageOf(err, say, t('Could not open the conversation.')));
      }
    },
    [items, say, t],
  );

  const back = () => {
    setSelectedId(null);
    setConversation(null);
    setMessages([]);
    window.history.replaceState(null, '', '/console');
  };

  const act = async (action: ConsoleAction) => {
    if (!selectedId) return;
    setError(null);
    setBusy(action);
    try {
      const snap = await runConsoleAction(selectedId, action);
      setConversation(snap.conversation);
      setMessages((cur) => mergeMessages(cur, snap.messages));
    } catch (err) {
      setError(messageOf(err, say, t('Could not complete the action.')));
      // Another analyst may have changed the conversation: show the current state.
      try {
        const snap = await fetchConversation(selectedId);
        setConversation(snap.conversation);
        setMessages(snap.messages);
      } catch {
        // silent
      }
    } finally {
      setBusy(null);
      void refreshQueue();
    }
  };

  const reply = async (text: string, ticketId: string | null): Promise<boolean> => {
    if (!selectedId) return false;
    setError(null);
    setBusy('reply');
    try {
      const { message, savedTo, ticketWarning } = await sendAnalystMessage(selectedId, text, ticketId);
      setMessages((cur) => mergeMessages(cur, [message]));
      if (savedTo) setSavedReplies((cur) => ({ ...cur, [message.id]: savedTo }));
      setError(ticketWarning && say(ticketWarning));
      if (ticketId) void loadTickets(selectedId, true);
      void refreshQueue();
      return true;
    } catch (err) {
      setError(messageOf(err, say, t('Could not send the reply.')));
      return false;
    } finally {
      setBusy(null);
    }
  };

  /** Returns what went wrong, for the form under the reply, or null. */
  const save = async (messageId: string, ticketId: string): Promise<string | null> => {
    if (!selectedId) return null;
    try {
      const saved = await saveReply(selectedId, messageId, ticketId);
      if (selectedRef.current === selectedId) setSavedReplies((cur) => ({ ...cur, [messageId]: saved.ticketId }));
      return null;
    } catch (err) {
      return messageOf(err, say, t('Could not save the reply to the ticket.'));
    } finally {
      void loadTickets(selectedId, true);
    }
  };

  /** Returns what went wrong, for the form in the panel, or null. */
  const resolve = async (ticketId: string, input: ResolveTicketRequest): Promise<string | null> => {
    if (!selectedId) return null;
    try {
      const snap = await resolveTicket(selectedId, ticketId, input);
      if (selectedRef.current === selectedId) {
        setConversation(snap.conversation);
        setMessages((cur) => mergeMessages(cur, snap.messages));
      }
      return null;
    } catch (err) {
      return messageOf(err, say, t('Could not resolve the ticket.'));
    } finally {
      // The list shows the real state, also when somebody else had already resolved it.
      await loadTickets(selectedId, true);
    }
  };

  // The open conversation uses the newest version we have (from the queue or from its own polling).
  const current = conversation && selectedId === conversation.id ? conversation : null;

  const canResolve =
    current !== null && allowedActions(current, viewer).reply && tickets.status === 'ok' && tickets.canResolve;

  return (
    <div className="flex min-h-0 flex-1">
      <QueuePane
        items={items}
        filter={filter}
        onFilter={chooseFilter}
        selectedId={selectedId}
        onSelect={(id) => void select(id)}
        viewer={viewer}
        now={now}
        className={current ? 'hidden lg:flex' : 'flex w-full'}
      />

      {current ? (
        <>
          <ConversationPane
            conversation={current}
            messages={messages}
            savedReplies={savedReplies}
            tickets={tickets.status === 'ok' ? tickets.tickets : null}
            viewer={viewer}
            now={now}
            busy={busy}
            error={error}
            onAction={(a) => void act(a)}
            onReply={reply}
            onSaveReply={save}
            onBack={back}
            onTogglePanel={() => setPanelOpen((v) => !v)}
          />
          <EmployeePanel
            conversation={current}
            tickets={tickets}
            onRetry={() => void loadTickets(current.id)}
            onResolve={canResolve ? resolve : undefined}
            className="hidden min-[1360px]:flex"
          />
          {panelOpen && (
            <div
              className="fixed inset-0 z-20 flex justify-end bg-ink/20 min-[1360px]:hidden"
              onClick={() => setPanelOpen(false)}
            >
              <div onClick={(e) => e.stopPropagation()} className="flex h-full shadow-card">
                <EmployeePanel
                  conversation={current}
                  tickets={tickets}
                  onRetry={() => void loadTickets(current.id)}
                  onResolve={canResolve ? resolve : undefined}
                  onClose={() => setPanelOpen(false)}
                  className="flex"
                />
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="hidden flex-1 flex-col items-center justify-center gap-3 bg-desk/40 px-8 text-center lg:flex">
          <MessagesSquare className="size-6 text-ink-3" aria-hidden="true" />
          <p className="max-w-sm text-[14px] text-ink-3">
            {t(
              'Choose a conversation from the queue. You will see the full history, the reason for the handoff and every decision the agent made.',
            )}
          </p>
          {error && <p className="text-[13px] text-danger-text">{error}</p>}
        </div>
      )}
    </div>
  );
}
