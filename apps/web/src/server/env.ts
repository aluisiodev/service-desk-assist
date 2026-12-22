import 'server-only';
import { z } from 'zod';

const blankAsUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const opt = <T extends z.ZodType>(schema: T) => z.preprocess(blankAsUndefined, schema);

const EnvSchema = z.object({
  NODE_ENV: opt(z.enum(['development', 'production', 'test']).default('development')),
  SERVICE_DESK_URL: opt(z.url().default('http://localhost:4010')),
  SERVICE_DESK_API_KEY: opt(z.string().min(16).default('dev-only-service-desk-key')),
  APP_DATABASE_URL: opt(z.string().default('file:data/app.db')),
  APP_DATABASE_AUTH_TOKEN: opt(z.string().optional()),

  // AI: main provider, fallback and models. Without a key, the provider is ignored.
  LLM_PROVIDER: opt(z.enum(['google', 'groq', 'none']).default('google')),
  LLM_FALLBACK_PROVIDER: opt(z.enum(['google', 'groq', 'none']).default('groq')),
  LLM_GOOGLE_MODEL: opt(z.string().default('gemini-flash-lite-latest')),
  LLM_GROQ_MODEL: opt(z.string().default('openai/gpt-oss-120b')),
  GOOGLE_GENERATIVE_AI_API_KEY: opt(z.string().optional()),
  GOOGLE_API_KEY: opt(z.string().optional()),
  GROQ_API_KEY: opt(z.string().optional()),

  // Usage limits (0 turns them off). Per minute: per employee. Daily: AI replies across the whole app.
  CHAT_RATE_LIMIT_PER_MINUTE: opt(z.coerce.number().int().min(0).default(10)),
  AI_DAILY_CALL_LIMIT: opt(z.coerce.number().int().min(0).default(300)),

  // Google Workspace integration. Without the key, the integration routes stay off (404).
  WORKSPACE_INTEGRATION_KEY: opt(z.string().min(32, 'must have at least 32 characters').optional()),
  WORKSPACE_RATE_LIMIT_PER_MINUTE: opt(z.coerce.number().int().min(0).default(60)),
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
