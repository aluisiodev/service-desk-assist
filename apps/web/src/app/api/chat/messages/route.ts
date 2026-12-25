import { requestLanguage } from '@/server/language';
import { SendMessageInputSchema, type ChatStreamEvent } from '@/lib/chat';
import { container } from '@/server/container';
import { apiError, describeError, readJson, withUser } from '@/server/http';

/**
 * POST /api/chat/messages: sends an employee message and returns, in real time (NDJSON,
 * one event per line), the stored message, each action of the agent while it works and,
 * at the end, the new messages.
 */
export const POST = withUser('employee', async (user, req) => {
  const { text } = SendMessageInputSchema.parse(await readJson(req));
  const { conversations, chatRateLimit } = await container();

  // The per-minute limit protects the AI quota: it only applies when the assistant will reply.
  // With an analyst (or waiting for one), employees write at their own pace, with no wait.
  const current = await conversations.getOrStart(user);
  const limit = current.status === 'agent' ? chatRateLimit.hit(user.employeeId) : ({ ok: true } as const);
  if (!limit.ok) {
    const res = apiError(
      429,
      'rate_limited',
      `You sent too many messages in a row. Wait ${limit.retryAfterSec} ${limit.retryAfterSec === 1 ? 'second' : 'seconds'} and try again.`,
    );
    res.headers.set('retry-after', String(limit.retryAfterSec));
    return res;
  }
  const language = await requestLanguage();
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (event: ChatStreamEvent) => controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      try {
        const result = await conversations.sendEmployeeMessage(user, text, (event) => write(event), language);
        write({ type: 'done', ...result });
      } catch (err) {
        const { code, message } = describeError(err);
        write({ type: 'error', error: { code, message } });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    },
  });
});
