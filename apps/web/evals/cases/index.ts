import type { EvalCase } from '../harness';
import { CORE_CASES } from './core';
import { DEVELOPMENT_CASES } from './development';
import { HELD_OUT_CASES } from './held-out';

export const CASE_SETS = {
  /** To work on the agent: its failures can be read and fixed. */
  dev: [...CORE_CASES, ...DEVELOPMENT_CASES],
  /** Kept apart, to measure without having adjusted the agent to it. */
  'held-out': HELD_OUT_CASES,
} satisfies Record<string, readonly EvalCase[]>;

export type CaseSet = keyof typeof CASE_SETS;
export const isCaseSet = (name: string): name is CaseSet => Object.hasOwn(CASE_SETS, name);
