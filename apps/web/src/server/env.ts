import 'server-only';
import { z } from 'zod';
import { LLM_PROVIDERS } from './agent/llm/providers';

const blankAsUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const opt = <T extends z.ZodType>(schema: T) => z.preprocess(blankAsUndefined, schema);

export const EnvSchema = z
  .object({
    NODE_ENV: opt(z.enum(['development', 'production', 'test']).default('development')),
    SERVICE_DESK_URL: opt(z.url().default('http://localhost:4010')),
    SERVICE_DESK_API_KEY: opt(z.string().min(16).default('dev-only-service-desk-key')),
    APP_DATABASE_URL: opt(z.string().default('file:data/app.db')),
    APP_DATABASE_AUTH_TOKEN: opt(z.string().optional()),

    // AI: main provider, fallback and models. Without a key, the provider is ignored.
    LLM_PROVIDER: opt(z.enum([...LLM_PROVIDERS, 'none']).default('google')),
    LLM_FALLBACK_PROVIDER: opt(z.enum([...LLM_PROVIDERS, 'none']).default('groq')),
    // Any API in the OpenAI format. Keys and models are read by llmSettingsFrom.
    LLM_CUSTOM_BASE_URL: opt(
      z
        .url({ protocol: /^https?$/, message: 'must be an address such as https://ai.example.com/v1' })
        .refine(
          (u) => !/\/(chat\/completions|responses)\/*$/.test(u),
          'use the base address, without /chat/completions',
        )
        .optional(),
    ),
    LLM_CUSTOM_MODEL: opt(z.string().optional()),
    LLM_CUSTOM_TOOL_CHOICE: opt(z.enum(['required', 'auto']).default('required')),

    // Usage limits (0 turns them off). Per minute: per employee. Daily: AI replies across the whole app.
    CHAT_RATE_LIMIT_PER_MINUTE: opt(z.coerce.number().int().min(0).default(10)),
    AI_DAILY_CALL_LIMIT: opt(z.coerce.number().int().min(0).default(300)),

    // Google Workspace integration. Without the key, the integration routes stay off (404).
    WORKSPACE_INTEGRATION_KEY: opt(z.string().min(32, 'must have at least 32 characters').optional()),
    WORKSPACE_RATE_LIMIT_PER_MINUTE: opt(z.coerce.number().int().min(0).default(60)),
  })
  .superRefine((e, ctx) => {
    // Without this, a forgotten variable would silently leave the app in basic mode.
    if (e.LLM_PROVIDER !== 'custom' && e.LLM_FALLBACK_PROVIDER !== 'custom') return;
    for (const name of ['LLM_CUSTOM_BASE_URL', 'LLM_CUSTOM_MODEL'] as const) {
      if (!e[name]) ctx.addIssue({ code: 'custom', path: [name], message: 'required when the provider is "custom"' });
    }
  });

export type AppEnv = z.infer<typeof EnvSchema>;

let cached: AppEnv | undefined;

/** App variables, validated once. The root .env is loaded by next.config.ts. */
export function env(): AppEnv {
  if (cached) return cached;
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid web app configuration:\n${problems}`);
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.SERVICE_DESK_API_KEY === 'dev-only-service-desk-key') {
    throw new Error('Set SERVICE_DESK_API_KEY in production.');
  }
  cached = parsed.data;
  return cached;
}
