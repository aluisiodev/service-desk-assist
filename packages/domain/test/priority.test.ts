import { describe, expect, it } from 'vitest';
import { classifyPriority, type PriorityFacts } from '../src';

const facts = (over: Partial<PriorityFacts>): PriorityFacts => ({
  type: 'INC',
  impact: 'individual',
  blocksWork: false,
  hasWorkaround: false,
  sameDayCommitment: false,
  ...over,
});

describe('classifyPriority', () => {
  it('critical: work stopped for a team or the whole company', () => {
    expect(classifyPriority(facts({ impact: 'team', blocksWork: true })).priority).toBe('critical');
    expect(classifyPriority(facts({ impact: 'company', blocksWork: true })).priority).toBe('critical');
  });

  it('high: stops one person from working', () => {
    const d = classifyPriority(facts({ blocksWork: true }));
    expect(d).toMatchObject({ priority: 'high', rule: 'high_blocks_work' });
  });

  it('high: same-day commitment (the VPN case before the 2 PM meeting)', () => {
    const d = classifyPriority(facts({ sameDayCommitment: true }));
    expect(d).toMatchObject({ priority: 'high', rule: 'high_same_day_commitment' });
    expect(d.reason).toMatch(/commitment today/);
  });

  it('high: a possible security incident, even if the person can still work', () => {
    const incident = { securityIncident: true, hasWorkaround: true };
    expect(classifyPriority(facts(incident))).toMatchObject({ priority: 'high', rule: 'high_security_incident' });
    const everybody = facts({ securityIncident: true, impact: 'company', blocksWork: true });
    expect(classifyPriority(everybody).priority).toBe('critical');
  });

  it('medium: gets in the way, but there is a workaround', () => {
    expect(classifyPriority(facts({ blocksWork: true, hasWorkaround: true })).priority).toBe('medium');
    expect(classifyPriority(facts({ impact: 'team', hasWorkaround: true })).priority).toBe('medium');
  });

  it('low: request with no urgency', () => {
    expect(classifyPriority(facts({ type: 'REQ' })).priority).toBe('low');
  });

  it('an urgent request gets a higher priority', () => {
    expect(classifyPriority(facts({ type: 'REQ', sameDayCommitment: true })).priority).toBe('high');
  });

  it('records the assumption when the impact is unknown', () => {
    const d = classifyPriority(facts({ impact: 'unknown' }));
    expect(d.assumptions).toHaveLength(1);
  });
});
