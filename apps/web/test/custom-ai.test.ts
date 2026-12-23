import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildResponder } from '@/server/agent/build-responder';
import { llmSettingsFrom } from '@/server/agent/llm/providers';
import { ConversationService } from '@/server/conversations/service';
import { EnvSchema } from '@/server/env';
import { ANA, createConversationRepo, createServiceDesk, draftsFor, NOW } from './helpers';

vi.mock('server-only', () => ({}));

/** Minimal server in the OpenAI format: it checks the tickets and then replies. */
let server: Server | undefined;
afterEach(() => server?.close());

async function startAi() {
  const requests: { url?: string; authorization?: string; model: string; tool_choice: string }[] = [];
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const body = JSON.parse(raw) as { model: string; tool_choice: string };
      requests.push({
        url: req.url,
        authorization: req.headers.authorization,
        model: body.model,
        tool_choice: body.tool_choice,
      });
      const call =
        requests.length === 1
          ? { name: 'list_tickets', arguments: '{"include_closed":false}' }
          : {
              name: 'reply',
              arguments: JSON.stringify({
                message: 'Hello from the company AI',
                intent: 'greeting',
                understanding: 'test',
                confidence: 0.9,
                reason: 'test',
              }),
            };
      const chunk = (delta: object, finish_reason: string | null) =>
        res.write(
          `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
        );
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      chunk(
        {
          role: 'assistant',
          tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function', function: call }],
        },
        null,
      );
      chunk({}, 'tool_calls');
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
  return { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, requests };
}

async function chatWith(vars: Record<string, string>) {
  const repo = await createConversationRepo();
  const sd = await createServiceDesk();
  const drafts = draftsFor(repo);
  const { responder, chain } = buildResponder(
    { provider: 'custom', fallbackProvider: 'none', llm: llmSettingsFrom(vars) },
    { serviceDesk: sd.access, drafts },
  );
  const service = new ConversationService({ repo, responder, serviceDesk: sd.access, drafts, clock: () => NOW });
  const { messages } = await service.sendEmployeeMessage(ANA, 'My laptop is slow');
  return { reply: messages.at(-1)!, chain };
}

describe('your own AI (LLM_PROVIDER=custom)', () => {
  it('talks to the address, key and model from .env, with the real tools', async () => {
    const ai = await startAi();
    const { reply, chain } = await chatWith({
      LLM_CUSTOM_BASE_URL: `${ai.baseUrl}/`,
      LLM_CUSTOM_API_KEY: 'company-key',
      LLM_CUSTOM_MODEL: 'vendor/model-1',
    });
    expect(chain[0]).toBe('Custom AI (vendor/model-1)');
    expect(reply.text).toBe('Hello from the company AI');
    expect(reply.trace).toMatchObject({ engine: 'Custom AI (vendor/model-1)', tools: ['list_tickets', 'reply'] });
    expect(ai.requests).toHaveLength(2);
    expect(ai.requests[0]).toEqual({
      url: '/v1/chat/completions',
      authorization: 'Bearer company-key',
      model: 'vendor/model-1',
      tool_choice: 'required',
    });
  });

  it('works without a key and with tool_choice auto', async () => {
    const ai = await startAi();
    const { reply } = await chatWith({
      LLM_CUSTOM_BASE_URL: ai.baseUrl,
      LLM_CUSTOM_MODEL: 'local',
      LLM_CUSTOM_TOOL_CHOICE: 'auto',
    });
    expect(reply.text).toBe('Hello from the company AI');
    expect(ai.requests[0]!.tool_choice).toBe('auto');
  });

  it('refuses to start with a half-filled or wrong configuration', () => {
    const problems = (vars: Record<string, string>) =>
      EnvSchema.safeParse(vars).error?.issues.map((i) => i.path.join('.')) ?? [];
    expect(problems({ LLM_PROVIDER: 'custom' })).toEqual(['LLM_CUSTOM_BASE_URL', 'LLM_CUSTOM_MODEL']);
    expect(
      problems({
        LLM_PROVIDER: 'custom',
        LLM_CUSTOM_BASE_URL: 'https://ai.example.com/v1/chat/completions',
        LLM_CUSTOM_MODEL: 'm',
      }),
    ).toEqual(['LLM_CUSTOM_BASE_URL']);
    expect(problems({ LLM_CUSTOM_BASE_URL: '' })).toEqual([]);
  });
});
