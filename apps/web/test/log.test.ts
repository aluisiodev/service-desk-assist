import { APICallError } from 'ai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BasicResponder } from '@/server/agent/basic-responder';
import { FallbackResponder } from '@/server/agent/fallback-responder';
import { LlmResponder } from '@/server/agent/llm/llm-responder';
import { ConversationService } from '@/server/conversations/service';
import { logger, withLogFields, withRequestId } from '@/server/log';
import { describeError } from '@/server/api-error';
import { ANA, createConversationRepo, createServiceDesk, draftsFor, NOW } from './helpers';
import { scriptedModel } from './scripted-model';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const lines = () => {
  const out: string[] = [];
  return { out, log: logger('test', (_, line) => out.push(line)) };
};

describe('log', () => {
  it('every line says which request and conversation it belongs to, in any part of the app', async () => {
    const { out, log } = lines();
    await withRequestId(() =>
      withLogFields({ conversation: 'c_1' }, async () => {
        await Promise.resolve();
        log.warn('ticket system down', { ticket: 'INC-1', nothing: undefined }, new Error('no answer'));
      }),
    );
    expect(out[0]).toMatch(
      /^\[test\] ticket system down request=[0-9a-f]{8} conversation=c_1 ticket=INC-1 error="Error: no answer" stack=/,
    );
    expect(out[0]).not.toContain('\n');
  });

  it('LOG_FORMAT=json writes one JSON per line', () => {
    vi.stubEnv('LOG_FORMAT', 'json');
    const { out, log } = lines();
    log.info('replied', { by: 'an "AI"', ms: 12 });
    expect(JSON.parse(out[0]!)).toMatchObject({
      level: 'info',
      area: 'test',
      message: 'replied',
      by: 'an "AI"',
      ms: 12,
    });
  });

  it('an unexpected error gives the person the code of its log line', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { message } = withRequestId(() => describeError(new Error('secret detail')));
    const code = /code: ([0-9a-f]{8})/.exec(message)?.[1];
    expect(message).not.toContain('secret detail');
    expect(spy.mock.calls[0]![0]).toContain(`request=${code}`);
  });

  it('what people write is not logged, not even when the AI fails', async () => {
    const printed: unknown[][] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void printed.push(args));
    }
    const text = 'my-private-sentence about the VPN';
    const repo = await createConversationRepo();
    const { access: serviceDesk } = await createServiceDesk();
    const drafts = draftsFor(repo);
    const error = new APICallError({
      message: 'overloaded',
      url: 'https://ai.example.com',
      requestBodyValues: { input: text },
      responseBody: text,
      statusCode: 503,
      isRetryable: false,
    });
    const ai = new LlmResponder({ name: 'AI', model: scriptedModel([{ error }]).model, deps: { serviceDesk, drafts } });
    const responder = new FallbackResponder([ai, new BasicResponder(serviceDesk, drafts)]);
    const service = new ConversationService({ repo, responder, serviceDesk, drafts, clock: () => NOW });
    const { conversation } = await service.sendEmployeeMessage(ANA, text);

    const log = JSON.stringify(printed);
    expect(log).toContain('AI failed, trying the next one');
    expect(log).toMatch(new RegExp(`replied conversation=${conversation.id} by=`));
    expect(log).not.toContain('my-private-sentence');
  });
});
