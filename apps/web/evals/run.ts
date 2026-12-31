/**
 * Evals of the agent's decisions with the real AI providers (uses the keys in .env).
 *
 *   npm run evals                       → development set, every provider configured in .env
 *   npm run evals -- google             → a single provider (google, groq or custom)
 *   npm run evals -- google held-out    → the separate set, for the score to publish
 *   npm run evals -- google x3          → each case three times, to see what is unstable
 *   npm run evals -- google vpn         → only the cases whose id contains "vpn"
 *   npm run evals -- google fresh       → ignores an unfinished run and starts over
 *
 * Each case is a conversation with an expected result (see cases/). The script measures the error
 * rate, shows what failed and saves the details and a report in evals/results/. Keys are never
 * displayed. If the provider's quota runs out, it stops: the same command continues later.
 *
 * Exit code: 0 passed, 1 below EVALS_MIN_SCORE (share of the cases that must pass, default 0.8)
 * or not configured, 2 unfinished.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LlmResponder } from '../src/server/agent/llm/llm-responder';
import { LLM_PROVIDERS, llmSettingsFrom, providerOptions, type LlmProvider } from '../src/server/agent/llm/providers';
import { CASE_SETS, isCaseSet, type CaseSet } from './cases';
import { misconfigured, providerRefused, runCase, type CaseResult } from './harness';
import { describeRate, markdownReport, summarize } from './report';
import { findUnfinished, saveRun, versionOf, type RunFile } from './run-file';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const resultsDir = join(here, 'results');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

const settings = llmSettingsFrom(process.env);
const isProvider = (a: string): a is LlmProvider => (LLM_PROVIDERS as readonly string[]).includes(a);
const repeatOf = (a: string) => /^x([1-9])$/.exec(a)?.[1];

const args = process.argv.slice(2);
const targets: readonly LlmProvider[] = args.some(isProvider) ? args.filter(isProvider) : LLM_PROVIDERS;
const set: CaseSet = args.find(isCaseSet) ?? 'dev';
const repeat = Number(args.map(repeatOf).find(Boolean) ?? 1);
const fresh = args.includes('fresh');
const filter = args.find((a) => !isProvider(a) && !isCaseSet(a) && !repeatOf(a) && a !== 'fresh') ?? null;
const cases = CASE_SETS[set].filter((c) => !filter || c.id.includes(filter));
const minScore = Number(process.env.EVALS_MIN_SCORE ?? 0.8);
const waitSeconds = Number(process.env.EVALS_RATE_LIMIT_WAIT_S ?? 60);
const MAX_WAITS = 3;

if (cases.length === 0) {
  console.log(`No case in the ${set} set has "${filter}" in its id.`);
  process.exit(1);
}

const version = versionOf(root, [
  'apps/web/evals',
  'apps/web/src/server/agent',
  'apps/web/src/server/conversations',
  'apps/web/src/server/drafts',
  'packages/domain/src',
  'packages/ticket-desk/src',
  'services/service-desk/src',
]);
const commit = (() => {
  const git = (...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
  try {
    return git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain', '-uno') ? ' + local changes' : '');
  } catch {
    return 'unknown';
  }
})();

// Mastra prints the provider's raw error (dozens of lines). Here the case result already
// says what failed, so those messages are left out to keep the report readable.
const consoleError = console.error.bind(console);
console.error = (...a: unknown[]) => {
  const first = typeof a[0] === 'string' ? a[0] : '';
  if (/^(Upstream LLM API error|Error in agent stream)/.test(first)) return;
  consoleError(...a);
};

function print(result: CaseResult, run: number) {
  // Which cases of the held-out set failed is not for reading (see held-out.ts).
  const mark = set === 'held-out' ? '·' : { passed: '✓', failed: '✗', no_reply: '!' }[result.outcome];
  const replies = result.observation.replies;
  const secs = replies.reduce((s, r) => s + r.durationMs, 0) / 1000;
  const tokens = replies.reduce((s, r) => s + r.tokens, 0);
  const label = repeat > 1 ? `${result.id} (${run}/${repeat})` : result.id;
  console.log(`  ${mark} ${label.padEnd(30)} ${secs.toFixed(1)} s  ${tokens} tokens`);
  if (result.outcome === 'passed' || set === 'held-out') return;
  if (result.outcome === 'no_reply') {
    console.log(`      ! no reply: ${replies.find((r) => r.failure)?.failure ?? 'nothing came back'}`);
    return;
  }
  for (const f of result.failed) console.log(`      ✗ ${f}`);
  for (const c of replies.flatMap((r) => r.falseClaims)) console.log(`      · ${c.kind}: "${c.excerpt}"`);
  for (const c of replies.flatMap((r) => r.refusedClaims)) console.log(`      · held back, ${c.kind}: "${c.excerpt}"`);
  console.log(`      · tools: ${result.observation.tools.join(' → ') || '(none)'}`);
  console.log(`      · last reply: ${(replies.at(-1)?.text ?? '(none)').replace(/\s+/g, ' ').slice(0, 160)}`);
}

type Ending = 'passed' | 'below' | 'unfinished' | 'not_configured' | 'skipped';

interface Ended {
  readonly name: string;
  readonly ending: Ending;
  readonly line: string;
}

async function evaluate(provider: LlmProvider): Promise<Ended> {
  const options = providerOptions(provider, settings);
  const name = options?.name ?? provider;
  console.log(`\n══════ Evals · ${name} · ${set} set ══════`);
  if (!options) {
    console.log('  (skipped: not configured in .env)');
    return { name, ending: 'skipped', line: 'not configured in .env' };
  }

  const key = { provider: name, set, repeat, filter, version };
  const unfinished = fresh ? null : findUnfinished(resultsDir, key);
  const startedAt = unfinished?.run.startedAt ?? new Date().toISOString();
  const file = unfinished?.file ?? join(resultsDir, `${provider}-${set}-${startedAt.replace(/[:.]/g, '-')}.json`);
  const results: CaseResult[] = [...(unfinished?.run.results ?? [])];
  const planned = Array.from({ length: repeat }, (_, i) => cases.map((c) => ({ c, run: i + 1 }))).flat();
  if (unfinished) console.log(`  Continuing the unfinished run: ${results.length} of ${planned.length} done.`);
  const save = (complete: boolean) => {
    const run: RunFile = { ...key, startedAt, commit: unfinished?.run.commit ?? commit, complete, results };
    saveRun(resultsDir, file, run);
    return run;
  };

  for (const { c, run } of planned.slice(results.length)) {
    const attempt = () => runCase((deps) => new LlmResponder({ ...options, deps }), c);
    // The free plan has a per-minute limit (on Gemini, 15 requests): that is not an agent
    // error, so we wait for the window to pass and repeat the case.
    let result = await attempt();
    for (let wait = 1; wait <= MAX_WAITS && providerRefused(result); wait++) {
      console.log(`  … ${c.id}: limit or outage at the provider, waiting ${waitSeconds} s (${wait}/${MAX_WAITS})`);
      await new Promise((r) => setTimeout(r, waitSeconds * 1000));
      result = await attempt();
    }
    if (misconfigured(result)) {
      console.log('  The provider refused the key. Check it in .env.');
      return { name, ending: 'not_configured', line: 'the key was refused' };
    }
    if (providerRefused(result)) {
      const line = `stopped at ${results.length} of ${planned.length}: the provider still refuses (daily quota?)`;
      console.log(`\n  ${line}.\n  Nothing is lost: run the same command later (or tomorrow) to continue.`);
      return { name, ending: 'unfinished', line };
    }
    results.push(result);
    save(false);
    print(result, run);
  }

  const run = save(true);
  const summary = summarize(results);
  const report = file.replace(/\.json$/, '.md');
  writeFileSync(report, markdownReport(run, summary, results));
  console.log(`\n  Error rate: ${describeRate(summary.errorRate)}, ${summary.noReply} without a reply`);
  console.log(`  Replies in which the AI claimed something false: ${describeRate(summary.falseClaims)}`);
  console.log(`  Still there in what the employee reads: ${describeRate(summary.falseClaimsShown)}`);
  console.log(`  Replies in the wrong language: ${describeRate(summary.wrongLanguage)}`);
  if (repeat > 1) console.log(`  Unstable cases: ${summary.unstable.length}`);
  console.log(`  Report: ${relative(process.cwd(), report)}`);
  const ending = 1 - summary.errorRate.rate >= minScore ? 'passed' : 'below';
  return { name, ending, line: `error rate ${describeRate(summary.errorRate)}` };
}

const outcomes: Ended[] = [];
for (const t of targets) outcomes.push(await evaluate(t));

console.log('\n══════ Summary ══════');
for (const o of outcomes) console.log(`  ${o.name}: ${o.line}`);
const ended = (...endings: Ending[]) => outcomes.some((o) => endings.includes(o.ending));
process.exit(
  ended('below', 'not_configured') || outcomes.every((o) => o.ending === 'skipped') ? 1 : ended('unfinished') ? 2 : 0,
);
