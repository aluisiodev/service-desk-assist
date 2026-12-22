import type { LlmResponderOptions } from './llm-responder';

/** Providers that can be chosen in .env (LLM_PROVIDER and LLM_FALLBACK_PROVIDER). */
export const LLM_PROVIDERS = ['google', 'groq', 'custom'] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

export interface LlmSettings {
  readonly googleModel: string;
  readonly groqModel: string;
  readonly hasGoogleKey: boolean;
  readonly hasGroqKey: boolean;
  /** Any API in the OpenAI format (company gateway, vLLM, Ollama…). */
  readonly custom?: CustomLlm | undefined;
}

export interface CustomLlm {
  /** Base address, without /chat/completions (e.g. https://ai.example.com/v1). */
  readonly baseUrl: string;
  readonly model: string;
  /** Local servers usually have no key. */
  readonly apiKey?: string | undefined;
  readonly toolChoice: 'required' | 'auto';
}

type ProviderOptions = Pick<LlmResponderOptions, 'name' | 'model' | 'toolChoice' | 'providerOptions'>;

/** What each provider needs to answer, or null if it is not configured. Used by the app and by the evals. */
export function providerOptions(provider: LlmProvider, s: LlmSettings): ProviderOptions | null {
  switch (provider) {
    case 'google':
      if (!s.hasGoogleKey) return null;
      return { name: `Gemini (${s.googleModel})`, model: `google/${s.googleModel}`, toolChoice: 'required' };
    case 'groq':
      if (!s.hasGroqKey) return null;
      return {
        name: `Groq (${s.groqModel})`,
        model: `groq/${s.groqModel}`,
        // On Groq, 'required' makes the provider refuse text replies (error 400).
        toolChoice: 'auto',
        // gpt-oss models "think" before replying; low effort = faster and cheaper.
        ...(s.groqModel.includes('gpt-oss') ? { providerOptions: { groq: { reasoningEffort: 'low' } } } : {}),
      };
    case 'custom':
      if (!s.custom) return null;
      return {
        name: `Custom AI (${s.custom.model})`,
        model: {
          providerId: 'custom',
          modelId: s.custom.model,
          url: s.custom.baseUrl,
          // The client requires a key; servers without authentication ignore it.
          apiKey: s.custom.apiKey ?? 'not-needed',
        },
        toolChoice: s.custom.toolChoice,
      };
  }
}

const filled = (v: string | undefined): string | undefined => v?.trim() || undefined;

/** Reads the AI variables. Shared by env.ts (the app) and the scripts, which do not load the whole app. */
export function llmSettingsFrom(e: Record<string, string | undefined>): LlmSettings {
  const baseUrl = filled(e.LLM_CUSTOM_BASE_URL)?.replace(/\/+$/, '');
  const model = filled(e.LLM_CUSTOM_MODEL);
  return {
    googleModel: filled(e.LLM_GOOGLE_MODEL) ?? 'gemini-flash-lite-latest',
    groqModel: filled(e.LLM_GROQ_MODEL) ?? 'openai/gpt-oss-120b',
    hasGoogleKey: Boolean(filled(e.GOOGLE_GENERATIVE_AI_API_KEY) ?? filled(e.GOOGLE_API_KEY)),
    hasGroqKey: Boolean(filled(e.GROQ_API_KEY)),
    ...(baseUrl && model
      ? {
          custom: {
            baseUrl,
            model,
            apiKey: filled(e.LLM_CUSTOM_API_KEY),
            toolChoice: filled(e.LLM_CUSTOM_TOOL_CHOICE) === 'auto' ? ('auto' as const) : ('required' as const),
          },
        }
      : {}),
  };
}
