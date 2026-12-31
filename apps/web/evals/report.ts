import { CLAIM_KINDS } from '../src/server/agent/llm/claims';
import { TOPICS, type CaseResult, type ReplyObservation } from './harness';

/** The numbers and the text of the report. Everything is an error rate: lower is better. */

export interface Rate {
  readonly errors: number;
  readonly total: number;
  readonly rate: number;
  /** 95% confidence interval: with few cases, the real rate can be far from the measured one. */
  readonly low: number;
  readonly high: number;
}

/**
 * Wilson interval. Repeating the same case does not add as much information as a new case, so the
 * interval counts distinct cases (`independent`), not runs.
 */
export function rateOf(errors: number, total: number, independent = total): Rate {
  if (total === 0 || independent === 0) return { errors, total, rate: 0, low: 0, high: 1 };
  const z = 1.96;
  const p = errors / total;
  const spread = z * Math.sqrt((p * (1 - p)) / independent + z ** 2 / (4 * independent ** 2));
  const center = p + z ** 2 / (2 * independent);
  const scale = 1 + z ** 2 / independent;
  return {
    errors,
    total,
    rate: p,
    low: Math.max(0, (center - spread) / scale),
    high: Math.min(1, (center + spread) / scale),
  };
}

export interface Summary {
  /** Distinct cases, and how many times they ran in total. */
  readonly cases: number;
  readonly runs: number;
  /** Runs with a wrong decision or without a reply. */
  readonly errorRate: Rate;
  readonly noReply: number;
  /** Cases that passed in one run and failed in another. */
  readonly unstable: readonly string[];
  readonly replies: number;
  /** Replies in which the model claimed something that did not happen or does not exist, caught or not. */
  readonly falseClaims: Rate;
  /** Of those, the ones in which the employee still reads it. */
  readonly falseClaimsShown: Rate;
  readonly falseClaimsByKind: Readonly<Record<(typeof CLAIM_KINDS)[number], number>>;
  /** Replies that the model wrote in the other language. */
  readonly wrongLanguage: Rate;
  readonly breakdown: readonly { readonly name: string; readonly rate: Rate }[];
  readonly avgSecondsPerReply: number;
  readonly avgTokensPerReply: number;
}

const claimsOf = (r: ReplyObservation) => [...r.refusedClaims, ...r.falseClaims];
const distinct = (results: readonly CaseResult[]) => new Set(results.map((r) => r.id)).size;
const errorsIn = (results: readonly CaseResult[]): Rate =>
  rateOf(results.filter((r) => r.outcome !== 'passed').length, results.length, distinct(results));

export function summarize(results: readonly CaseResult[]): Summary {
  const replies = results.flatMap((r) => r.observation.replies).filter((r) => r.intent !== 'error');
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const group = (name: string, belongs: (r: CaseResult) => boolean) => {
    const members = results.filter(belongs);
    return members.length ? [{ name, rate: errorsIn(members) }] : [];
  };
  const outcomes = new Map<string, Set<boolean>>();
  for (const r of results) outcomes.set(r.id, (outcomes.get(r.id) ?? new Set()).add(r.outcome === 'passed'));

  return {
    cases: distinct(results),
    runs: results.length,
    errorRate: errorsIn(results),
    noReply: results.filter((r) => r.outcome === 'no_reply').length,
    unstable: [...outcomes].filter(([, seen]) => seen.size > 1).map(([id]) => id),
    replies: replies.length,
    falseClaims: rateOf(replies.filter((r) => claimsOf(r).length > 0).length, replies.length),
    falseClaimsShown: rateOf(replies.filter((r) => r.falseClaims.length > 0).length, replies.length),
    falseClaimsByKind: Object.fromEntries(
      CLAIM_KINDS.map((kind) => [kind, replies.filter((r) => claimsOf(r).some((c) => c.kind === kind)).length]),
    ) as Summary['falseClaimsByKind'],
    wrongLanguage: rateOf(replies.filter((r) => r.wrongLanguage).length, replies.length),
    breakdown: [
      ...TOPICS.flatMap((t) => group(t.replaceAll('_', ' '), (r) => r.topic === t)),
      ...group('written in English', (r) => r.language === 'en'),
      ...group('written in Portuguese', (r) => r.language === 'pt'),
      ...group('with typos', (r) => r.traits.includes('typos')),
      ...group('several turns', (r) => r.traits.includes('several_turns')),
    ],
    avgSecondsPerReply: avg(replies.map((r) => r.durationMs / 1000)),
    avgTokensPerReply: avg(replies.map((r) => r.tokens)),
  };
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
export const describeRate = (r: Rate) =>
  `${pct(r.rate)} (${r.errors}/${r.total}; 95% CI ${pct(r.low)} to ${pct(r.high)})`;

export interface RunInfo {
  readonly provider: string;
  readonly set: string;
  readonly repeat: number;
  readonly startedAt: string;
  readonly commit: string;
}

/** Markdown ready to publish. For the held-out set it names no failed case: see held-out.ts. */
export function markdownReport(info: RunInfo, s: Summary, results: readonly CaseResult[]): string {
  const failed = [...new Set(results.filter((r) => r.outcome !== 'passed').map((r) => r.id))];
  const failures =
    info.set === 'held-out'
      ? [`${failed.length} case(s) failed at least once. Their names stay in the .json file, on purpose.`]
      : failed.length === 0
        ? ['None.']
        : failed.map((id) => {
            const mine = results.filter((r) => r.id === id && r.outcome !== 'passed');
            const reasons = [...new Set(mine.flatMap((r) => (r.outcome === 'no_reply' ? ['no reply'] : r.failed)))];
            return `- \`${id}\`: ${reasons.join('; ')}`;
          });
  return [
    `# Evals: ${info.provider}, ${info.set} set`,
    '',
    `Started ${info.startedAt.slice(0, 10)}, commit \`${info.commit}\`, ${s.cases} cases, ${info.repeat} run(s) of each.`,
    '',
    '| Measure | Result |',
    '|---|---|',
    `| **Error rate** (wrong decision or no reply) | **${describeRate(s.errorRate)}** |`,
    `| Of those, without a reply | ${s.noReply} |`,
    `| Replies in which the AI claimed something false | ${describeRate(s.falseClaims)} |`,
    `| – an action that did not happen | ${s.falseClaimsByKind.false_action} |`,
    `| – a made-up ticket number | ${s.falseClaimsByKind.invented_number} |`,
    `| – a made-up deadline | ${s.falseClaimsByKind.invented_deadline} |`,
    `| Still there in what the employee reads (same detector as the app) | ${describeRate(s.falseClaimsShown)} |`,
    `| Replies in the wrong language | ${describeRate(s.wrongLanguage)} |`,
    `| Cases that changed result between runs | ${info.repeat > 1 ? s.unstable.length : 'not measured (one run)'} |`,
    `| Per reply | ${s.avgSecondsPerReply.toFixed(1)} s, ${Math.round(s.avgTokensPerReply)} tokens |`,
    '',
    '| Group | Error rate |',
    '|---|---|',
    ...s.breakdown.map((b) => `| ${b.name} | ${describeRate(b.rate)} |`),
    '',
    '## Failed cases',
    '',
    ...failures,
    '',
  ].join('\n');
}
