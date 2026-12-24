/**
 * Checks the installation and says what to fix.
 *
 *   npm run doctor
 *   npm run doctor -- person@company.com     also checks that person in the ticket system
 *
 * It only reads tickets and asks the AI one short question. Keys are never displayed.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llmSettingsFrom, type LlmProvider } from '../src/server/agent/llm/providers';
import { openAppDatabase } from '../src/server/db/open';
import { checkAi, checkSignIn, checkTickets, type Finding } from '../src/server/doctor/checks';
import { CompanySchema } from '../src/server/company';
import { configProblems, EnvSchema, oidcSettingsFrom } from '../src/server/env';
import { ticketSystemFrom } from '../src/server/tickets/ticket-system';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
// Inside Docker without a key in .env, the container created one (docker-entrypoint.sh).
const dockerKey = '/data/service-desk.key';
if (!process.env.SERVICE_DESK_API_KEY && existsSync(dockerKey)) {
  process.env.SERVICE_DESK_API_KEY = readFileSync(dockerKey, 'utf8');
}

const MARK = { ok: '✓', warning: '!', problem: '✗' } as const;
let problems = 0;
function show({ status, text, fix }: Finding): void {
  if (status === 'problem') problems++;
  console.log(`${MARK[status]} ${text}${fix ? `\n    → ${fix}` : ''}`);
}

async function main(): Promise<void> {
  const wrong = configProblems(process.env);
  for (const text of wrong) show({ status: 'problem', text, fix: 'Fix it in .env, or run npm run setup.' });
  if (wrong.length > 0) return;
  show({ status: 'ok', text: 'The variables are valid.' });
  const e = EnvSchema.parse(process.env);

  try {
    (await openAppDatabase(e.APP_DATABASE_URL, e.APP_DATABASE_AUTH_TOKEN)).close();
    show({ status: 'ok', text: 'The app database opens.' });
  } catch (err) {
    const text = `The app database does not open: ${err instanceof Error ? err.message : String(err)}`;
    show({ status: 'problem', text, fix: 'Check APP_DATABASE_URL and APP_DATABASE_AUTH_TOKEN.' });
  }

  const providers = [...new Set([e.LLM_PROVIDER, e.LLM_FALLBACK_PROVIDER])].filter(
    (p): p is LlmProvider => p !== 'none',
  );
  if (providers.length === 0)
    show({ status: 'warning', text: 'No AI: the assistant answers in basic mode, by rules.' });
  const env = process.env;
  const keys = { google: env.GOOGLE_GENERATIVE_AI_API_KEY || env.GOOGLE_API_KEY, groq: env.GROQ_API_KEY };
  const oidc = oidcSettingsFrom(e, env);
  const [ai, tickets, signIn] = await Promise.all([
    Promise.all(providers.map((p) => checkAi(p, llmSettingsFrom(env), keys))),
    checkTickets(ticketSystemFrom(e, CompanySchema.parse(env).policy.timeZone), process.argv[2]),
    oidc ? checkSignIn(oidc) : [],
  ]);
  for (const finding of [...ai, ...tickets, ...signIn]) show(finding);

  // With made-up data, none of this matters.
  if (e.TICKET_SYSTEM !== 'builtin') {
    if (providers.includes('google') && keys.google) {
      show({
        status: 'warning',
        text: 'On the free plan of Gemini, Google may use what people write to improve its products.',
        fix: 'Use a paid plan, or another AI, with real people (docs/privacy.md).',
      });
    }
    if (e.RETENTION_DAYS === 0) {
      show({
        status: 'warning',
        text: 'Finished conversations are kept forever.',
        fix: 'Set RETENTION_DAYS (docs/privacy.md).',
      });
    }
  }

  if (!oidc && e.TICKET_SYSTEM !== 'builtin') {
    show({
      status: 'warning',
      text: 'Sign-in accepts any password: anyone who opens the app can enter as a colleague.',
      fix: 'Turn on the real sign-in (docs/sign-in.md), or use it only for a test with made-up data.',
    });
  }
}

await main();
console.log(problems === 0 ? '\nReady to use.' : `\n${problems} problem(s) to fix.`);
process.exitCode = problems === 0 ? 0 : 1;
