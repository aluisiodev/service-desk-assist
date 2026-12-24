import type { AiBudget } from '../limits/ai-budget';
import { BasicResponder } from './basic-responder';
import { BudgetedResponder } from './budgeted-responder';
import { FallbackResponder } from './fallback-responder';
import { LlmResponder } from './llm/llm-responder';
import { providerOptions, type LlmProvider, type LlmSettings } from './llm/providers';
import type { TurnDeps } from './llm/turn';
import { RoutedResponder } from './routed-responder';
import type { AgentResponder } from './types';

export interface ResponderConfig {
  readonly provider: LlmProvider | 'none';
  readonly fallbackProvider: LlmProvider | 'none';
  readonly llm: LlmSettings;
}

/**
 * Builds who replies: rule shortcuts → main AI → fallback AI → basic mode.
 * Providers without a key are ignored, so with no keys at all the app runs in basic
 * mode. Keys live only in the environment.
 */
export function buildResponder(
  config: ResponderConfig,
  deps: TurnDeps,
  budget?: AiBudget,
): { responder: AgentResponder; chain: string[]; aiNames: string[] } {
  const basic = new BasicResponder(deps.serviceDesk, deps.drafts);
  const make = (p: LlmProvider | 'none'): AgentResponder | null => {
    const options = p === 'none' ? null : providerOptions(p, config.llm);
    return options && new LlmResponder({ ...options, deps });
  };

  const ais = [...new Set([config.provider, config.fallbackProvider])]
    .map(make)
    .filter((r): r is AgentResponder => r !== null);
  if (ais.length === 0) return { responder: basic, chain: [basic.name], aiNames: [] };

  const chain = new FallbackResponder([...ais, basic]);
  // The quota only counts replies that go through the AI; rule shortcuts cost nothing.
  const ai = budget && budget.dailyLimit > 0 ? new BudgetedResponder(chain, basic, budget) : chain;
  return {
    responder: new RoutedResponder(basic, ai, deps.serviceDesk.numbers),
    chain: [...ais.map((a) => a.name), basic.name],
    // The people who write want to know the company, not the model: "Gemini (gemini-flash…)".
    aiNames: ais.map((a) => a.name.replace(/ \(.*\)$/, '')),
  };
}
