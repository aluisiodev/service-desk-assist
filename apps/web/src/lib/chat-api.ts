import { z } from 'zod';
import {
  ChatActionResultSchema,
  ChatSnapshotSchema,
  ChatStreamEventSchema,
  type AgentStep,
  type ChatActionResult,
  type ChatMessage,
  type ChatSnapshot,
} from './chat';

/** Browser calls to the /api/chat routes, with response validation. */

export class ChatApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const ErrorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
const NETWORK_ERROR = 'No connection. Check your internet and try again.';

async function request(url: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: { 'content-type': 'application/json', ...init?.headers },
      cache: 'no-store',
    });
  } catch {
    throw new ChatApiError('network', NETWORK_ERROR, 0);
  }
  if (!res.ok) {
    const parsed = ErrorSchema.safeParse(await res.json().catch(() => null));
    if (res.status === 401) window.location.assign('/login');
    throw new ChatApiError(
      parsed.success ? parsed.data.error.code : 'http_error',
      parsed.success ? parsed.data.error.message : 'Something went wrong. Please try again.',
      res.status,
    );
  }
  return res;
}

/** Calls an API route and validates the response (also used by the console). */
export async function call<T extends z.ZodType>(schema: T, url: string, init?: RequestInit): Promise<z.output<T>> {
  const res = await request(url, init);
  return schema.parse(await res.json());
}

export const fetchSnapshot = (after = 0, conversationId?: string): Promise<ChatSnapshot> =>
  call(
    ChatSnapshotSchema,
    `/api/chat?after=${after}${conversationId ? `&conversation=${encodeURIComponent(conversationId)}` : ''}`,
  );

export const startNewConversation = (): Promise<ChatSnapshot> =>
  call(ChatSnapshotSchema, '/api/chat/new', { method: 'POST' });

export const draftAction = (draftId: string, action: 'confirm' | 'cancel'): Promise<ChatActionResult> =>
  call(ChatActionResultSchema, `/api/chat/drafts/${encodeURIComponent(draftId)}/${action}`, { method: 'POST' });

export interface SendCallbacks {
  /** The employee's message was saved. */
  onMessage?: (message: ChatMessage) => void;
  /** The agent performed an action ("checked your tickets"). */
  onStep?: (step: AgentStep) => void;
}

/** Sends a message and follows the reply in real time (NDJSON). */
export async function sendMessage(text: string, callbacks: SendCallbacks = {}): Promise<ChatActionResult> {
  const res = await request('/api/chat/messages', { method: 'POST', body: JSON.stringify({ text }) });
  if (!res.body) throw new ChatApiError('http_error', 'Empty response from the server.', res.status);

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let result: ChatActionResult | null = null;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
        if (!line) continue;
        const event = ChatStreamEventSchema.parse(JSON.parse(line));
        if (event.type === 'message') callbacks.onMessage?.(event.message);
        else if (event.type === 'step') callbacks.onStep?.(event.step);
        else if (event.type === 'done') result = { conversation: event.conversation, messages: event.messages };
        else if (event.type === 'error') throw new ChatApiError(event.error.code, event.error.message, 200);
      }
    }
  } catch (err) {
    if (err instanceof ChatApiError) throw err;
    throw new ChatApiError('network', NETWORK_ERROR, 0);
  }
  if (!result)
    throw new ChatApiError('network', 'The connection dropped before the reply finished. Refresh the page.', 0);
  return result;
}
