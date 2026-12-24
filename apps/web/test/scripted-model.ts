import type { Agent } from '@mastra/core/agent';
import { MockLanguageModelV3 } from 'ai/test';

type AgentModel = ConstructorParameters<typeof Agent>[0]['model'];

/**
 * Simulated AI model for tests: each call to the model consumes the next "step" of the
 * script (call tools or reply with text). It lets us test the real agent (Mastra, tools,
 * rules) with no network, no key and no cost.
 */
export type ScriptStep =
  | { readonly tools: readonly { readonly name: string; readonly args: Record<string, unknown> }[] }
  | { readonly text: string }
  | { readonly error: Error; readonly once?: boolean }
  /** The provider accepts the request and never answers. */
  | { readonly hangs: true };

const usage = {
  inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 20, text: 20, reasoning: 0 },
};

export function scriptedModel(script: readonly ScriptStep[]) {
  const steps = [...script];
  const prompts: unknown[] = [];
  const model = new MockLanguageModelV3({
    provider: 'test',
    modelId: 'script',
    doStream: async (options) => {
      prompts.push(options.prompt);
      const step = steps[0] ?? { text: '(end of script)' };
      // "Persistent" failure: the provider stays down even with new attempts.
      // With `once`, the failure happens only once (e.g. a malformed call that works when repeated).
      if ('error' in step) {
        if (step.once) steps.shift();
        throw step.error;
      }
      if ('hangs' in step) return new Promise<never>(() => {});
      steps.shift();
      const parts: unknown[] = [{ type: 'stream-start', warnings: [] }];
      if ('text' in step) {
        parts.push(
          { type: 'text-start', id: 't1' },
          { type: 'text-delta', id: 't1', delta: step.text },
          { type: 'text-end', id: 't1' },
          { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage },
        );
      } else {
        step.tools.forEach((t, i) =>
          parts.push({
            type: 'tool-call',
            toolCallId: `call-${prompts.length}-${i}`,
            toolName: t.name,
            input: JSON.stringify(t.args),
          }),
        );
        parts.push({ type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage });
      }
      return {
        stream: new ReadableStream({
          start(controller) {
            for (const p of parts) controller.enqueue(p as never);
            controller.close();
          },
        }),
      };
    },
  });
  // The AI SDK mock implements the same specification (v3) that Mastra accepts.
  return { model: model as unknown as AgentModel, prompts, remaining: () => steps.length };
}
