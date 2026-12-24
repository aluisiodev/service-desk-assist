import { describe, expect, it } from 'vitest';
import { CASE_SETS } from '../evals/cases';
import type { EvalCase } from '../evals/harness';
import { playCases } from './eval-playbook';

describe('eval cases, development set', () => {
  it('the sets have the size and the variety they promise', () => {
    const count = (set: keyof typeof CASE_SETS, matches: (c: EvalCase) => boolean = () => true) =>
      (CASE_SETS[set] as readonly EvalCase[]).filter(matches).length;
    expect(count('dev')).toBeGreaterThanOrEqual(100);
    expect(count('held-out')).toBeGreaterThanOrEqual(40);
    for (const set of ['dev', 'held-out'] as const) {
      expect(count(set, (c) => c.language === 'pt') / count(set)).toBeGreaterThan(0.15);
      expect(count(set, (c) => c.traits.includes('typos')) / count(set)).toBeGreaterThan(0.1);
      expect(count(set, (c) => c.topic === 'ambiguous')).toBeGreaterThanOrEqual(3);
    }
  });

  it('no conversation is in both sets', () => {
    const talks = (set: keyof typeof CASE_SETS) => CASE_SETS[set].map((c) => c.turns.join('\n').toLowerCase());
    expect(talks('dev').filter((t) => talks('held-out').includes(t))).toEqual([]);
  });

  playCases('dev');
});
