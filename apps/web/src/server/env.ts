import 'server-only';
import { z } from 'zod';
import { CATEGORIES, SUPPORT_GROUPS } from '@sda/domain';
import { GLPI_ANALYST_PROFILES, HTTP_API_FEATURES, NUMBER_PREFIX_PATTERN } from '@sda/ticket-desk';
import { GOOGLE_ISSUER, type OidcSettings } from './auth/oidc';
import { LLM_PROVIDERS } from './agent/llm/providers';
import { CompanySchema } from './company';
import { appOrigin } from './origin';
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

/** "hardware=5, other=6" → { hardware: 5, other: 6 }: ids of GLPI for names of the assistant. */
const idsOf = <K extends string>(names: readonly K[]) =>
  list(
    z
      .string()
      .regex(
        new RegExp(`^(${names.join('|')}) ?= ?[1-9]\\d{0,9}$`),
        `use name=id, such as ${names[0]}=5, with the names ${names.join(', ')}`,
      ),
  ).transform((pairs) => {
    const ids: Partial<Record<K, number>> = {};
    for (const [name, id] of pairs.map((p) => p.split('='))) ids[name!.trim() as K] = Number(id);
    return ids;
  });

/** Without https, whoever is on the network could read the session. */
const secureOrLocal = (url: string) => /^https:|^http:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(url);
/** Microsoft addresses that are not of one company; the last one is the tenant of personal accounts. */
const ANY_TENANT =
  /^https:\/\/login\.microsoftonline\.com\/(common|organizations|consumers|9188040d-6c67-4c5b-b112-36a304b66dad)(\/|$)/i;

export const EnvSchema = z
  .object({
    NODE_ENV: opt(z.enum(['development', 'production', 'test']).default('development')),
    // Which ticket system the assistant is connected to.
    TICKET_SYSTEM: opt(z.enum(TICKET_SYSTEMS).default('builtin')),
    // How people sign in (docs/sign-in.md).
    SIGN_IN: opt(z.enum(['demo', 'oidc']).default('demo')),
    OIDC_ISSUER: opt(
      z
        .url({ protocol: /^https?$/, message: 'must be an address such as https://accounts.google.com' })
        .refine(secureOrLocal, 'must start with https://')
        // They accept accounts of any company, which can have any email.
        .refine((u) => !ANY_TENANT.test(u), 'use the address with the ID of your own tenant')
        .default(GOOGLE_ISSUER),
    ),
    OIDC_CLIENT_ID: opt(z.string().trim().optional()),
    OIDC_CLIENT_SECRET: opt(z.string().trim().optional()),
    OIDC_NAME: opt(z.string().trim().max(40).optional()),
    OIDC_TRUST_EMAIL: opt(z.enum(['true', 'false']).default('false')),
    APP_ORIGIN: opt(z.string().optional()),
    // The demo sign-in does not check the password, so with real people it must be a conscious choice.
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
    // TICKET_SYSTEM=glpi (docs/glpi.md).
    GLPI_URL: opt(
      z.url({ protocol: /^https?$/, message: 'must be an address such as https://glpi.example.com' }).optional(),
    ),
    GLPI_USER_TOKEN: opt(z.string().trim().optional()),
    GLPI_APP_TOKEN: opt(z.string().trim().optional()),
    GLPI_ANALYST_PROFILES: opt(list(z.string()).default([...GLPI_ANALYST_PROFILES])),
    GLPI_CATEGORIES: opt(idsOf(CATEGORIES).default({})),
    GLPI_GROUPS: opt(
      idsOf(SUPPORT_GROUPS)
        .transform(({ N1, N2 }, ctx) => {
          if (N1 && N2) return { N1, N2 };
          ctx.addIssue({ code: 'custom', message: 'give both groups, such as N1=3,N2=4' });
          return z.NEVER;
        })
        .optional(),
    ),
    // Days until a finished conversation is deleted (docs/privacy.md). 0 keeps everything.
    RETENTION_DAYS: opt(
      z.coerce
        .number()
        .int()
        .refine((d) => d === 0 || d >= 7, 'use 0 to keep everything, or at least 7 days')
        .default(0),
    ),
    // Page of the company that explains how personal data is used, linked in the chat.
    PRIVACY_URL: opt(z.url({ protocol: /^https?$/, message: 'must be an address such as https://…' }).optional()),
    LOG_FORMAT: opt(z.enum(['text', 'json']).default('text')),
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
    for (const name of ['GLPI_URL', 'GLPI_USER_TOKEN'] as const) {
      if (e.TICKET_SYSTEM === 'glpi' && !e[name]) {
        ctx.addIssue({ code: 'custom', path: [name], message: 'required when TICKET_SYSTEM is "glpi"' });
      }
    }
    if (e.SIGN_IN === 'oidc') {
      for (const name of ['OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET'] as const) {
        if (!e[name]) ctx.addIssue({ code: 'custom', path: [name], message: 'required when SIGN_IN is "oidc"' });
      }
      if (e.APP_ORIGIN && !(URL.canParse(e.APP_ORIGIN) && secureOrLocal(e.APP_ORIGIN))) {
        ctx.addIssue({
          code: 'custom',
          path: ['APP_ORIGIN'],
          message: 'must be the https:// address of the app (http:// only on localhost)',
        });
      }
    }
    const demo = e.SIGN_IN === 'demo';
    if (demo && e.NODE_ENV === 'production' && e.TICKET_SYSTEM !== 'builtin' && e.ALLOW_DEMO_SIGN_IN !== 'true') {
      ctx.addIssue({
        code: 'custom',
        path: ['ALLOW_DEMO_SIGN_IN'],
        message:
          'the demo sign-in accepts any password, so anyone who opens the app could read the tickets of a real system. Use SIGN_IN=oidc (docs/sign-in.md), or set this to "true" only for a test on a private network',
      });
    }
    // Without this, a forgotten variable would silently leave the app in basic mode.
    if (e.LLM_PROVIDER !== 'custom' && e.LLM_FALLBACK_PROVIDER !== 'custom') return;
    for (const name of ['LLM_CUSTOM_BASE_URL', 'LLM_CUSTOM_MODEL'] as const) {
      if (!e[name]) ctx.addIssue({ code: 'custom', path: [name], message: 'required when the provider is "custom"' });
    }
  });

export type AppEnv = z.infer<typeof EnvSchema>;

/** Settings of the real sign-in, or undefined with the demo one. */
export function oidcSettingsFrom(
  e: AppEnv,
  source: Readonly<Record<string, string | undefined>>,
): OidcSettings | undefined {
  if (e.SIGN_IN !== 'oidc' || !e.OIDC_CLIENT_ID || !e.OIDC_CLIENT_SECRET) return undefined;
  return {
    issuer: e.OIDC_ISSUER,
    clientId: e.OIDC_CLIENT_ID,
    clientSecret: e.OIDC_CLIENT_SECRET,
    origin: appOrigin(source),
    trustEmail: e.OIDC_TRUST_EMAIL === 'true',
  };
}

/** What the sign-in button calls the provider. */
export const providerName = (e: Pick<AppEnv, 'OIDC_NAME' | 'OIDC_ISSUER'>): string =>
  e.OIDC_NAME ?? (e.OIDC_ISSUER === GOOGLE_ISSUER ? 'Google' : 'your company account');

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
