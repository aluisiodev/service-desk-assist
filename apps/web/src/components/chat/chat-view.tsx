'use client';

import { CONVERSATION_STATUS_LABELS } from '@sda/domain';
import { Bot, Check, CircleCheck, Hand, Headset, LoaderCircle, RotateCcw, SendHorizontal, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { AgentStep, ChatMessage, ChatSnapshot, ConversationView } from '@/lib/chat';
import { ChatApiError, draftAction, fetchSnapshot, sendMessage, startNewConversation } from '@/lib/chat-api';
import { ChatActionsContext, type ChatActions } from './chat-actions';
import { useTranslator } from '../language';
import { TopBar } from '../top-bar';
import { MessageItem } from './message-item';

/**
 * With an analyst in the conversation, we fetch new messages every 3 s; with the agent, every 8 s
 * (an analyst can take or close it from the console at any time).
 */
const POLL_MS_WITH_TEAM = 3_000;
const POLL_MS_IDLE = 8_000;

function mergeMessages(current: readonly ChatMessage[], incoming: readonly ChatMessage[]): ChatMessage[] {
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

interface ChatViewProps {
  readonly initial: ChatSnapshot;
  readonly engine: string;
  /** AI services that receive the messages. */
  readonly aiNames: readonly string[];
  readonly privacyUrl: string | null;
}

export function ChatView({ initial, engine, aiNames, privacyUrl }: ChatViewProps) {
  const { t, say } = useTranslator();
  const [conversation, setConversation] = useState<ConversationView>(initial.conversation);
  const [messages, setMessages] = useState<ChatMessage[]>(initial.messages);
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [liveSteps, setLiveSteps] = useState<AgentStep[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const sending = working;
  const lastSeq = messages.at(-1)?.seq ?? 0;
  // The limit only applies to the assistant; once it is used up, the next message goes to an analyst.
  const withAgent = conversation.status === 'agent';
  const limitReached = withAgent && conversation.employeeMessageCount >= conversation.messageLimit;
  const closed = conversation.status === 'closed';
  const used = { count: conversation.employeeMessageCount, limit: conversation.messageLimit };
  const canWrite = !sending && !closed;

  // Scrolls to the bottom when messages arrive, or when a notice takes some of their space.
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [messages.length, pendingText, liveSteps.length, conversation.status]);

  // Fetches new messages (analyst replies, state changes).
  useEffect(() => {
    if (sending || conversation.status === 'closed') return undefined;
    const withTeam = conversation.status === 'waiting_analyst' || conversation.status === 'with_analyst';
    const timer = setInterval(
      async () => {
        try {
          const snap = await fetchSnapshot(lastSeq, conversation.id);
          setConversation(snap.conversation);
          if (snap.conversation.id !== conversation.id) setMessages(snap.messages);
          else if (snap.messages.length) setMessages((cur) => mergeMessages(cur, snap.messages));
        } catch {
          // Silent polling: the next attempt covers short outages.
        }
      },
      withTeam ? POLL_MS_WITH_TEAM : POLL_MS_IDLE,
    );
    return () => clearInterval(timer);
  }, [conversation.status, conversation.id, lastSeq, sending]);

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || !canWrite) return;
      setError(null);
      setPendingText(text);
      setInput('');
      setLiveSteps([]);
      setWorking(true);
      let saved = false;
      try {
        const result = await sendMessage(text, {
          onMessage: (m) => {
            saved = true;
            setPendingText(null);
            setMessages((cur) => mergeMessages(cur, [m]));
          },
          onStep: (step) => setLiveSteps((cur) => [...cur, step]),
        });
        setConversation(result.conversation);
        setMessages((cur) => mergeMessages(cur, result.messages));
      } catch (err) {
        if (!saved) setInput(text);
        setError(err instanceof ChatApiError ? say(err.message) : t('Could not send it. Please try again.'));
      } finally {
        setPendingText(null);
        setWorking(false);
        setLiveSteps([]);
        inputRef.current?.focus();
      }
    },
    [canWrite, say, t],
  );

  const runDraftAction = useCallback(
    async (draftId: string, action: 'confirm' | 'cancel') => {
      setError(null);
      setWorking(true);
      try {
        const result = await draftAction(draftId, action);
        setConversation(result.conversation);
        setMessages((cur) => mergeMessages(cur, result.messages));
      } catch (err) {
        setError(err instanceof ChatApiError ? say(err.message) : t('Could not finish it. Please try again.'));
      } finally {
        setWorking(false);
      }
    },
    [say, t],
  );

  const actions: ChatActions = useMemo(
    () => ({
      send: (text) => void send(text),
      draftAction: (id, action) => void runDraftAction(id, action),
      editDraft: () => {
        setInput(t('I want to change the draft: '));
        inputRef.current?.focus();
      },
      busy: working,
    }),
    [send, runDraftAction, working, t],
  );

  // Ctrl/⌘ + Enter confirms the pending draft of the last reply.
  const pendingDraftId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const block = messages[i]!.blocks.find((b) => b.type === 'ticket_draft');
      if (block?.type === 'ticket_draft') return block.draft.status === 'pending' ? block.draft.id : null;
    }
    return null;
  }, [messages]);

  useEffect(() => {
    if (!pendingDraftId) return undefined;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !working) {
        e.preventDefault();
        void runDraftAction(pendingDraftId, 'confirm');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingDraftId, runDraftAction, working]);

  const newConversation = async () => {
    setError(null);
    try {
      const snap = await startNewConversation();
      setConversation(snap.conversation);
      setMessages(snap.messages);
      inputRef.current?.focus();
    } catch (err) {
      setError(err instanceof ChatApiError ? say(err.message) : t('Could not start a new conversation.'));
    }
  };

  // Shortcuts 1–4 for the quick replies of the last answer (with the field empty).
  const lastQuickReplies = useMemo(() => {
    const last = messages.at(-1);
    const block = last?.role === 'agent' ? last.blocks.find((b) => b.type === 'quick_replies') : undefined;
    return block?.type === 'quick_replies' ? block.options : [];
  }, [messages]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) return; // handled by the global shortcut
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send(input);
      return;
    }
    if (input === '' && /^[1-9]$/.test(e.key)) {
      const option = lastQuickReplies[Number(e.key) - 1];
      if (option) {
        e.preventDefault();
        void send(option.value ?? option.label);
      }
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send(input);
  };

  const pendingMessage: ChatMessage | null = pendingText
    ? {
        id: 'pending',
        seq: lastSeq + 1,
        role: 'employee',
        authorName: null,
        text: pendingText,
        blocks: [],
        trace: null,
        createdAt: new Date().toISOString(),
      }
    : null;

  return (
    <ChatActionsContext.Provider value={actions}>
      <TopBar here={t('Support')}>
        <StatusPill conversation={conversation} engine={engine} />
        <button
          type="button"
          onClick={newConversation}
          disabled={sending}
          className="flex h-8 items-center gap-1.5 rounded-lg border border-ink/12 px-2.5 text-[12.5px] font-medium text-ink-2 hover:bg-desk disabled:opacity-50"
          title={t('Close this conversation and start another')}
        >
          <RotateCcw className="size-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">{t('New conversation')}</span>
        </button>
      </TopBar>

      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex-1 overflow-y-auto" aria-live="polite" aria-relevant="additions">
          <div className="mx-auto flex min-h-full w-full max-w-[808px] flex-col justify-end gap-5 px-5 pb-1 pt-7 sm:px-8">
            {messages.length === 0 && !pendingMessage && <EmptyState basic={isBasicMode(engine)} onSend={send} />}
            {messages.map((m, i) => (
              <MessageItem key={m.id} message={m} isLast={i === messages.length - 1 && canWrite} onSend={send} />
            ))}
            {pendingMessage && <MessageItem message={pendingMessage} isLast={false} pending onSend={send} />}
            {sending && conversation.status === 'agent' && <WorkingLine steps={liveSteps} />}
            <div ref={endRef} />
          </div>
        </div>

        <form
          onSubmit={onSubmit}
          className="mx-auto flex w-full max-w-[808px] flex-col gap-1.5 px-5 pb-[18px] pt-2.5 sm:px-8"
        >
          <TeamBanner conversation={conversation} onNewConversation={newConversation} />
          {error && (
            <p role="alert" className="rounded-lg bg-danger-soft px-3.5 py-2 text-[13px] text-danger-text">
              {error}
            </p>
          )}
          <div className="flex min-h-12 items-end gap-2 rounded-xl border border-ink/12 bg-paper py-1.5 pl-4 pr-1.5 focus-within:border-cta">
            <label htmlFor="composer" className="sr-only">
              {t('Message')}
            </label>
            <textarea
              id="composer"
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              rows={1}
              maxLength={2000}
              disabled={closed}
              placeholder={
                closed
                  ? t('Conversation closed.')
                  : limitReached
                    ? t('Write and an analyst will continue with you…')
                    : conversation.status === 'agent'
                      ? t('Write to the assistant…')
                      : t('Write to the analyst…')
              }
              className="max-h-40 min-h-9 flex-1 resize-none bg-transparent py-2 text-[14.5px] text-ink outline-none focus-visible:outline-none placeholder:text-ink-3 disabled:cursor-not-allowed"
            />
            <button
              type="submit"
              disabled={!canWrite || input.trim() === ''}
              className="flex h-9 shrink-0 items-center gap-1.5 rounded-md bg-cta px-3 text-[13.5px] font-semibold text-white hover:bg-cta-hover disabled:opacity-50"
            >
              {sending ? (
                <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <SendHorizontal className="size-3.5" aria-hidden="true" />
              )}
              {t('Send')}
            </button>
          </div>
          {!closed && (
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 text-[12.5px]">
              <DataNotice aiNames={aiNames} privacyUrl={privacyUrl} />
              <p className={`ml-auto ${limitReached ? 'text-warning-text' : 'text-ink-3'}`}>
                {limitReached
                  ? t('Assistant limit reached: your next message goes to an analyst')
                  : withAgent
                    ? t('{count}/{limit} assistant messages in this session', used)
                    : // With the team, the counter stops and resumes if the conversation goes back to the assistant.
                      t('{count}/{limit} with the assistant · paused while an analyst helps you', used)}
              </p>
            </div>
          )}
        </form>
      </div>
    </ChatActionsContext.Provider>
  );
}

/** Who reads what the employee writes. Always visible, because it is in the chat that they decide what to write. */
function DataNotice({ aiNames, privacyUrl }: Pick<ChatViewProps, 'aiNames' | 'privacyUrl'>) {
  const { t } = useTranslator();
  return (
    <p className="text-ink-3">
      {aiNames.length > 0
        ? t('An AI ({names}) and the support team read what you write. Do not send passwords.', {
            names: aiNames.join(', '),
          })
        : t('The support team reads what you write. Do not send passwords.')}
      {privacyUrl && (
        <>
          {' '}
          <a href={privacyUrl} target="_blank" rel="noreferrer" className="text-primary-text hover:underline">
            {t('How your data is used')}
          </a>
        </>
      )}
    </p>
  );
}

const isBasicMode = (engine: string) => engine.includes('no AI');

function StatusPill({ conversation, engine }: { conversation: ConversationView; engine: string }) {
  const { t, say } = useTranslator();
  if (conversation.status === 'agent') {
    const basic = isBasicMode(engine);
    return (
      <span
        className={`flex items-center gap-[7px] rounded-full px-2.5 py-[5px] text-[12.5px] font-semibold ${basic ? 'bg-warning-soft text-warning-text' : 'bg-success-soft text-success-text'}`}
        title={t('Answering: {engine}', { engine: say(engine) })}
      >
        <span className={`size-[7px] rounded-full ${basic ? 'bg-warning' : 'bg-success'}`} />
        {basic ? t('Assistant in basic mode') : t('Assistant online')}
      </span>
    );
  }
  return (
    <span className="flex items-center gap-[7px] rounded-full bg-violet-soft px-2.5 py-[5px] text-[12.5px] font-semibold text-violet-text">
      <span className="size-[7px] rounded-full bg-violet" />
      {say(CONVERSATION_STATUS_LABELS[conversation.status])}
    </span>
  );
}

function TeamBanner({
  conversation,
  onNewConversation,
}: {
  conversation: ConversationView;
  onNewConversation: () => void;
}) {
  const { t } = useTranslator();
  if (conversation.status === 'closed') {
    return (
      <div
        className="flex flex-wrap items-center gap-2 rounded-lg bg-desk px-3.5 py-2 text-[13px] text-ink-2"
        role="status"
      >
        <CircleCheck className="size-4 shrink-0 text-success-text" aria-hidden="true" />
        <span className="flex-1">
          {t('This conversation has been closed. If you need anything else, start another one.')}
        </span>
        <button
          type="button"
          onClick={onNewConversation}
          className="h-8 rounded-lg bg-cta px-3 text-[12.5px] font-semibold text-white hover:bg-cta-hover"
        >
          {t('Start new conversation')}
        </button>
      </div>
    );
  }
  if (conversation.status === 'waiting_analyst') {
    return (
      <p
        className="flex items-center gap-2 rounded-lg bg-violet-soft px-3.5 py-2 text-[13px] text-violet-text"
        role="status"
      >
        <Hand className="size-4 shrink-0" aria-hidden="true" />
        {t('Waiting for an analyst. Service-desk assist is paused; your messages are saved for whoever helps you.')}
      </p>
    );
  }
  if (conversation.status === 'with_analyst') {
    return (
      <p
        className="flex items-center gap-2 rounded-lg bg-violet-soft px-3.5 py-2 text-[13px] text-violet-text"
        role="status"
      >
        <Headset className="size-4 shrink-0" aria-hidden="true" />
        {conversation.assignedAnalystName
          ? t('{name} is helping you.', { name: conversation.assignedAnalystName })
          : t('An analyst is helping you.')}
      </p>
    );
  }
  return null;
}

function EmptyState({ basic, onSend }: { basic: boolean; onSend: (text: string) => void }) {
  const { t } = useTranslator();
  const suggestions = [
    'What is the status of my tickets?',
    'My VPN shows error 809',
    'What are the service desk hours?',
  ] as const;
  return (
    <div className="flex flex-col items-start gap-4 pb-6">
      <span className="grid size-10 place-items-center rounded-full bg-primary-soft">
        <Bot className="size-5 text-primary-text" aria-hidden="true" />
      </span>
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-[30px] leading-tight tracking-[-0.5px] text-ink">{t('How can I help?')}</h1>
        <p className="text-[14.5px] text-ink-3">
          {t('Describe the problem in your own words. I check your tickets and the help center.')}
        </p>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {suggestions.map((s) => (
          <button
            key={s}
            type="button"
            // The rules of basic mode only read English.
            onClick={() => onSend(basic ? s : t(s))}
            className="rounded-lg border border-rule bg-paper px-3 py-[7px] text-[13.5px] font-medium text-ink hover:border-primary hover:bg-primary-soft hover:text-primary-text"
          >
            {t(s)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** While the agent works: the actions show up one by one, in real time. */
function WorkingLine({ steps }: { steps: readonly AgentStep[] }) {
  const { t, say } = useTranslator();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]" role="status" aria-live="polite">
      <span className="font-semibold text-ink">Service-desk assist</span>
      {steps.map((s, i) => (
        <span
          key={i}
          className={`flex items-center gap-[5px] ${s.status === 'error' ? 'text-danger-text' : 'text-ink-3'}`}
        >
          {s.status === 'error' ? (
            <X className="size-3" aria-hidden="true" />
          ) : (
            <Check className="size-3" aria-hidden="true" />
          )}
          {say(s.label)}
        </span>
      ))}
      <span className="flex items-center gap-1.5 text-ink-3">
        <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
        {steps.length === 0 ? t('reading your message…') : t('working…')}
      </span>
    </div>
  );
}
