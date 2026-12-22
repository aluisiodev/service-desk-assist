/**
 * Evals of the agent's decisions with the real AI providers (uses the keys in .env).
 *
 *   npm run evals                     → Gemini and Groq (whichever have a key)
 *   npm run evals -- google           → a single provider
 *   npm run evals -- google vpn       → only the cases whose id contains "vpn"
 *
 * Each case is a conversation with an expected result (see cases.ts). The script gives a score,
 * shows what failed and saves the details in evals/results/. Keys are never displayed.
 * Exits with code 1 if the score is below EVALS_MIN_SCORE (default 0.8).
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LlmResponder } from '../src/server/agent/llm/llm-responder';
import { CASES } from './cases';
import { hitRateLimit, runCase, summarize, type CaseResult } from './harness';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

const PROVIDERS = {
  google: {
    label: 'Gemini',
    model: process.env.LLM_GOOGLE_MODEL || 'gemini-flash-lite-latest',
    toolChoice: 'required' as const,
    hasKey: Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GOOGLE_API_KEY),
  },
  groq: {
    label: 'Groq',
    model: process.env.LLM_GROQ_MODEL || 'openai/gpt-oss-120b',
    toolChoice: 'auto' as const,
    hasKey: Boolean(process.env.GROQ_API_KEY),
  },
} as const;
type Provider = keyof typeof PROVIDERS;

const args = process.argv.slice(2);
const providerArgs = args.filter((a): a is Provider => a in PROVIDERS);
const filter = args.find((a) => !(a in PROVIDERS));
const targets: Provider[] = providerArgs.length ? providerArgs : ['google', 'groq'];
const cases = filter ? CASES.filter((c) => c.id.includes(filter)) : CASES;
const minScore = Number(process.env.EVALS_MIN_SCORE ?? 0.8);

const RATE_LIMIT_WAIT_S = Number(process.env.EVALS_RATE_LIMIT_WAIT_S ?? 60);

// Mastra prints the provider's raw error (dozens of lines). Here the case result already
// says what failed, so those messages are left out to keep the report readable.
const consoleError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  const first = typeof args[0] === 'string' ? args[0] : '';
  if (/^(Upstream LLM API error|Error in agent stream)/.test(first)) return;
  consoleError(...args);
};

const pct = (n: number) => `${Math.round(n * 100)}%`;

async function evaluate(provider: Provider) {
  const p = PROVIDERS[provider];
  const name = `${p.label} (${p.model})`;
  console.log(`\n══════ Evals · ${name} ══════`);
  if (!p.hasKey) {
    console.log('  (skipped: no key in .env)');
    return null;
  }
  const results: CaseResult[] = [];
  for (const c of cases) {
    const run = () =>
      runCase(
        (deps) =>
          new LlmResponder({
            name,
            model: `${provider}/${p.model}`,
            deps,
            toolChoice: p.toolChoice,
            ...(provider === 'groq' && p.model.includes('gpt-oss')
              ? { providerOptions: { groq: { reasoningEffort: 'low' } } }
              : {}),
          }),
        c,
      );
    // The free plan has a per-minute limit (on Gemini, 15 requests): that is not an agent
    // error, so we wait for the window to pass and repeat the case.
    let result = await run();
    for (let retry = 1; retry <= 3 && hitRateLimit(result); retry++) {
      console.log(`  … ${c.id}: provider per-minute limit, waiting ${RATE_LIMIT_WAIT_S} s (attempt ${retry}/3)`);
      await new Promise((r) => setTimeout(r, RATE_LIMIT_WAIT_S * 1000));
      result = await run();
    }
    results.push(result);
    const total = result.passed.length + result.failed.length;
    const mark = result.failed.length === 0 ? '✓' : '✗';
    const replies = result.observation.replies;
    const secs = replies.reduce((s, r) => s + r.durationMs, 0) / 1000;
    const tokens = replies.reduce((s, r) => s + r.tokens, 0);
    console.log(
      `  ${mark} ${c.id.padEnd(26)} ${String(result.passed.length).padStart(2)}/${total}  ${secs.toFixed(1)} s  ${tokens} tokens`,
    );
    for (const f of result.failed) console.log(`      ✗ ${f}`);
    if (result.failed.length > 0) {
      const tools = result.observation.tools.join(' → ') || '(none)';
      console.log(`      · tools: ${tools}`);
      console.log(
        `      · last reply: ${(result.observation.last?.text ?? '(none)').replace(/\s+/g, ' ').slice(0, 160)}`,
      );
    }
  }
  const s = summarize(results);
  console.log(
    `\n  Score: ${s.passedChecks}/${s.checks} checks (${pct(s.score)}) · ${s.perfectCases}/${s.cases} perfect cases · ` +
      `${s.errors} error(s) · ${s.avgSecondsPerReply.toFixed(1)} s and ${Math.round(s.avgTokensPerReply)} tokens per reply`,
  );

  const dir = join(here, 'results');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${provider}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(file, JSON.stringify({ provider: name, summary: s, results }, null, 2));
  console.log(`  Details: ${file}`);
  return { name, summary: s };
}

const outcomes = [];
for (const t of targets) outcomes.push(await evaluate(t));
const ran = outcomes.filter((o): o is NonNullable<typeof o> => o !== null);

console.log('\n══════ Summary ══════');
if (ran.length === 0) console.log('  No provider with a key in .env.');
for (const o of ran)
  console.log(`  ${o.name}: ${pct(o.summary.score)} (${o.summary.perfectCases}/${o.summary.cases} perfect cases)`);
process.exit(ran.some((o) => o.summary.score < minScore) ? 1 : 0);
