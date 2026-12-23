import 'server-only';
import { z } from 'zod';
import { HTTP_API_FEATURES, NUMBER_PREFIX_PATTERN } from '@sda/ticket-desk';
import { LLM_PROVIDERS } from './agent/llm/providers';
import { CompanySchema } from './company';
import { TICKET_SYSTEMS } from './tickets/ticket-system';

const blankAsUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const opt = <T extends z.ZodType>(schema: T) => z.preprocess(blankAsUndefined, schema);

/** "a, b" → ["a", "b"] */
const list = <T extends z.ZodType<unknown, string>>(item: T) =>
  z
    .string()
    .transform((v) =>
      v
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    )
    .pipe(z.array(item));

export const EnvSchema = z
  .object({
    NODE_ENV: opt(z.enum(['development', 'production', 'test']).default('development')),
    // Which ticket system the assistant is connected to.
    TICKET_SYSTEM: opt(z.enum(TICKET_SYSTEMS).default('builtin')),
    // Sign-in does not check the password yet, so with real people it must be a conscious choice.
    ALLOW_DEMO_SIGN_IN: opt(z.enum(['true', 'false']).default('false')),
    SERVICE_DESK_URL: opt(z.url().default('http://localhost:4010')),
    SERVICE_DESK_API_KEY: opt(z.string().min(16).default('dev-only-service-desk-key')),
    // TICKET_SYSTEM=http: an API of the company itself (docs/connectors.md).
    TICKET_API_URL: opt(
      z.url({ protocol: /^https?$/, message: 'must be an address such as https://tickets.example.com/api' }).optional(),
    ),
    TICKET_API_TOKEN: opt(z.string().optional()),
    TICKET_API_FEATURES: opt(list(z.enum(HTTP_API_FEATURES)).default([])),
    TICKET_NUMBER_PREFIXES: opt(
      list(z.string().regex(NUMBER_PREFIX_PATTERN, 'use prefixes such as INC-,REQ- or # for digits only'))
        .pipe(z.array(z.string()).min(1, 'give at least one prefix'))
        .default(['#']),
    ),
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
    if (e.TICKET_SYSTEM === 'http' && !e.TICKET_API_URL) {
      ctx.addIssue({ code: 'custom', path: ['TICKET_API_URL'], message: 'required when TICKET_SYSTEM is "http"' });
    }
    if (e.NODE_ENV === 'production' && e.TICKET_SYSTEM !== 'builtin' && e.ALLOW_DEMO_SIGN_IN !== 'true') {
      ctx.addIssue({
        code: 'custom',
        path: ['ALLOW_DEMO_SIGN_IN'],
        message:
          'sign-in accepts any password, so anyone who opens the app could read the tickets of a real system. Set it to "true" only for a test on a private network',
      });
    }
    // Without this, a forgotten variable would silently leave the app in basic mode.
    if (e.LLM_PROVIDER !== 'custom' && e.LLM_FALLBACK_PROVIDER !== 'custom') return;
    for (const name of ['LLM_CUSTOM_BASE_URL', 'LLM_CUSTOM_MODEL'] as const) {
      if (!e[name]) ctx.addIssue({ code: 'custom', path: [name], message: 'required when the provider is "custom"' });
    }
  });

export type AppEnv = z.infer<typeof EnvSchema>;

/** Everything wrong in the variables, in one list: "NAME: what to do". */
export function configProblems(source: NodeJS.ProcessEnv): string[] {
  return [EnvSchema.safeParse(source), CompanySchema.safeParse(source)]
    .flatMap((r) => r.error?.issues ?? [])
    .map((i) => `${i.path.join('.')}: ${i.message}`);
}

let cached: AppEnv | undefined;

/** App variables, validated once. The root .env is loaded by next.config.ts. */
export function env(): AppEnv {
  if (cached) return cached;
  const parsed = EnvSchema.safeParse(process.env);
  const problems = configProblems(process.env);
  if (!parsed.success || problems.length > 0) {
    throw new Error(`Invalid web app configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
  const usesDevKey =
    parsed.data.TICKET_SYSTEM === 'builtin' && parsed.data.SERVICE_DESK_API_KEY === 'dev-only-service-desk-key';
  if (parsed.data.NODE_ENV === 'production' && usesDevKey) {
    throw new Error('Set SERVICE_DESK_API_KEY in production.');
  }
  cached = parsed.data;
  return cached;
}
