import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CaseResult, Outcome } from '../evals/harness';
import { markdownReport, rateOf, summarize } from '../evals/report';
import { findUnfinished, saveRun, type RunFile } from '../evals/run-file';

type Claims = CaseResult['observation']['replies'][0]['falseClaims'];
const result = (
  id: string,
  outcome: Outcome,
  claims: { shown?: Claims; heldBack?: Claims; wrongLanguage?: boolean } = {},
) =>
  ({
    id,
    title: id,
    topic: 'question',
    language: 'en',
    traits: [],
    outcome,
    passed: [],
    failed: outcome === 'failed' ? ['did not prepare a draft'] : [],
    observation: {
      replies: [
        {
          intent: 'question',
          durationMs: 1000,
          tokens: 10,
          falseClaims: claims.shown ?? [],
          refusedClaims: claims.heldBack ?? [],
          wrongLanguage: claims.wrongLanguage ?? false,
        },
      ],
    },
  }) as unknown as CaseResult;

describe('eval report', () => {
  it('gives the error rate with its margin', () => {
    const r = rateOf(5, 100);
    expect(r.rate).toBe(0.05);
    expect(r.low).toBeCloseTo(0.0215, 3);
    expect(r.high).toBeCloseTo(0.1118, 3);
    // No failure in 10 cases does not prove a perfect agent.
    expect(rateOf(0, 10).high).toBeGreaterThan(0.25);
    // Repeating the same cases does not narrow the margin.
    expect(rateOf(15, 300, 100)).toMatchObject({ rate: 0.05, low: r.low, high: r.high });
  });

  it('counts wrong decisions, missing replies, false claims and unstable cases', () => {
    const s = summarize([
      result('a', 'passed'),
      result('a', 'failed', { shown: [{ kind: 'false_action', excerpt: 'I opened it.' }] }),
      result('b', 'no_reply'),
      result('b', 'no_reply'),
      result('c', 'failed', { wrongLanguage: true }),
      // The app held it back, but the model did write it.
      result('c', 'passed', { heldBack: [{ kind: 'invented_number', excerpt: 'INC-99999' }] }),
    ]);
    expect(s).toMatchObject({ cases: 3, runs: 6, noReply: 2, unstable: ['a', 'c'] });
    expect(s.errorRate).toMatchObject({ errors: 4, total: 6 });
    expect(s.wrongLanguage).toMatchObject({ errors: 1, total: 6 });
    expect(s.falseClaims.errors).toBe(2);
    expect(s.falseClaimsShown.errors).toBe(1);
    expect(s.falseClaimsByKind).toEqual({ false_action: 1, invented_number: 1, invented_deadline: 0 });
  });

  it('names the failed cases, except in the held-out set', () => {
    const results = [result('case-one', 'failed')];
    const info = { provider: 'Test', repeat: 1, startedAt: '2026-01-02T00:00:00Z', commit: 'abc1234' };
    const report = (set: string) => markdownReport({ ...info, set }, summarize(results), results);
    expect(report('dev')).toContain('`case-one`: did not prepare a draft');
    expect(report('held-out')).not.toContain('case-one');
  });
});

describe('unfinished runs', () => {
  const run: RunFile = {
    provider: 'Test',
    set: 'dev',
    repeat: 1,
    filter: null,
    version: 'v1',
    startedAt: '2026-01-02T00:00:00.000Z',
    commit: 'abc1234',
    complete: false,
    results: [result('a', 'passed')],
  };
  const key = { provider: 'Test', set: 'dev', repeat: 1, filter: null, version: 'v1' };

  it('continues the same run, but never one of another version or a finished one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sda-evals-'));
    expect(findUnfinished(join(dir, 'missing'), key)).toBeNull();
    saveRun(dir, join(dir, 'one.json'), run);
    expect(findUnfinished(dir, key)?.run.results).toHaveLength(1);
    expect(findUnfinished(dir, { ...key, version: 'v2' })).toBeNull();
    expect(findUnfinished(dir, { ...key, repeat: 3 })).toBeNull();
    saveRun(dir, join(dir, 'one.json'), { ...run, complete: true });
    expect(findUnfinished(dir, key)).toBeNull();
  });
});
