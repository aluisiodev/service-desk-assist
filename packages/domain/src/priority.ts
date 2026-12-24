import type { Impact, Priority, TicketType } from './types';

/**
 * Priority classification: combines impact (how many people) and urgency
 * (a commitment at risk). It is deterministic on purpose: the LLM extracts the facts from
 * the conversation and this function decides. That keeps the rule testable, cheap and explainable.
 */
export interface PriorityFacts {
  readonly type: TicketType;
  readonly impact: Impact;
  /** Something stopped / prevents work (vs. just getting in the way). */
  readonly blocksWork: boolean;
  /** A workaround exists. */
  readonly hasWorkaround: boolean;
  /** There is a same-day commitment that depends on the fix. */
  readonly sameDayCommitment: boolean;
  /** Phishing, malware, a leaked password, a lost or stolen device. */
  readonly securityIncident?: boolean;
}

export type PriorityRuleId =
  | 'critical_group_blocked'
  | 'high_security_incident'
  | 'high_blocks_work'
  | 'high_same_day_commitment'
  | 'medium_disruptive'
  | 'low_not_urgent';

export interface PriorityDecision {
  readonly priority: Priority;
  readonly rule: PriorityRuleId;
  /** Short sentence shown to the employee and to the analyst. */
  readonly reason: string;
  /** Assumptions made because information was missing (the agent should confirm them). */
  readonly assumptions: readonly string[];
}

export function classifyPriority(facts: PriorityFacts): PriorityDecision {
  const assumptions: string[] = [];
  if (facts.impact === 'unknown') {
    assumptions.push('Impact not provided: I assumed it affects only you.');
  }
  const collective = facts.impact === 'team' || facts.impact === 'company';

  if (collective && facts.blocksWork && !facts.hasWorkaround) {
    const who = facts.impact === 'company' ? 'the whole company' : 'a team';
    return {
      priority: 'critical',
      rule: 'critical_group_blocked',
      reason: `Work has stopped for ${who}, with no workaround.`,
      assumptions,
    };
  }
  // It may get worse by the minute even if the employee can still work.
  if (facts.securityIncident) {
    return {
      priority: 'high',
      rule: 'high_security_incident',
      reason: 'It may be a security incident.',
      assumptions,
    };
  }
  if (facts.sameDayCommitment) {
    return {
      priority: 'high',
      rule: 'high_same_day_commitment',
      reason: 'A commitment today depends on the fix.',
      assumptions,
    };
  }
  if (facts.blocksWork && !facts.hasWorkaround) {
    return {
      priority: 'high',
      rule: 'high_blocks_work',
      reason: collective
        ? 'It stops more than one person from working.'
        : 'It stops you from working and there is no workaround.',
      assumptions,
    };
  }
  if (facts.type === 'REQ' && !facts.blocksWork) {
    return {
      priority: 'low',
      rule: 'low_not_urgent',
      reason: 'Request with no urgency.',
      assumptions,
    };
  }
  return {
    priority: 'medium',
    rule: 'medium_disruptive',
    reason: facts.hasWorkaround
      ? 'It gets in the way, but there is a workaround.'
      : 'It gets in the way of work without stopping everything.',
    assumptions,
  };
}
