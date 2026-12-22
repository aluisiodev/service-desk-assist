import type { AiBudget } from '../limits/ai-budget';
import { BasicResponder } from './basic-responder';
import { BudgetedResponder } from './budgeted-responder';
import { FallbackResponder } from './fallback-responder';
import { LlmResponder } from './llm/llm-responder';
import type { TurnDeps } from './llm/turn';
import { RoutedResponder } from './routed-responder';
import type { AgentResponder } from './types';

export type LlmProvider = 'google' | 'groq' | 'none';

export interface ResponderConfig {
  readonly provider: LlmProvider;
  readonly fallbackProvider: LlmProvider;
  readonly googleModel: string;
  readonly groqModel: string;
  readonly hasGoogleKey: boolean;
  readonly hasGroqKey: boolean;
}

/**
 * Builds who replies: rule shortcuts → main AI → fallback AI → basic mode.
 * Providers without a key are ignored, so with no keys at all the app runs in basic
 * mode. Keys live only in the environment (Mastra reads them from GOOGLE_GENERATIVE_AI_API_KEY
 * e GROQ_API_KEY).
 */
export function buildResponder(
  config: ResponderConfig,
  deps: TurnDeps,
  budget?: AiBudget,
): { responder: AgentResponder; chain: string[] } {
  const basic = new BasicResponder(deps.serviceDesk);
  const make = (p: LlmProvider): AgentResponder | null => {
    if (p === 'google' && config.hasGoogleKey) {
      return new LlmResponder({ name: `Gemini (${config.googleModel})`, model: `google/${config.googleModel}`, deps });
    }
    if (p === 'groq' && config.hasGroqKey) {
      // On Groq, 'required' makes the provider refuse text replies (error 400).
      return new LlmResponder({
        name: `Groq (${config.groqModel})`,
        model: `groq/${config.groqModel}`,
        deps,
        toolChoice: 'auto',
        // gpt-oss models "think" before replying; low effort = faster and cheaper.
        ...(config.groqModel.includes('gpt-oss') ? { providerOptions: { groq: { reasoningEffort: 'low' } } } : {}),
      });
    }
    return null;
  };

  const ais = [...new Set([config.provider, config.fallbackProvider])]
    .map(make)
    .filter((r): r is AgentResponder => r !== null);
  if (ais.length === 0) return { responder: basic, chain: [basic.name] };

  const chain = new FallbackResponder([...ais, basic]);
  // The quota only counts replies that go through the AI; rule shortcuts cost nothing.
  const ai = budget && budget.dailyLimit > 0 ? new BudgetedResponder(chain, basic, budget) : chain;
  return { responder: new RoutedResponder(basic, ai), chain: [...ais.map((a) => a.name), basic.name] };
}
