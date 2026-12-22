import { describe, expect, it } from 'vitest';
import { canReopen, computeDueAt, computeSla } from '../src';

const sp = (isoLocal: string): Date => new Date(`${isoLocal}-03:00`);

describe('computeDueAt', () => {
  it('critical uses clock time (24-hour on-call)', () => {
    expect(computeDueAt('critical', sp('2026-10-31T23:00:00'))).toEqual(sp('2026-11-01T00:00:00'));
  });

  it('high: 4 business hours (prototype example: 09:43 → 13:43)', () => {
    expect(computeDueAt('high', sp('2026-10-27T09:43:00'))).toEqual(sp('2026-10-27T13:43:00'));
  });

  it('low: 5 business days', () => {
    expect(computeDueAt('low', sp('2026-10-27T10:00:00'))).toEqual(sp('2026-11-03T10:00:00'));
  });
});

describe('computeSla', () => {
  const base = { priority: 'medium' as const, slaReferenceAt: sp('2026-10-16T14:20:00').toISOString() };

  it('marks as overdue once the deadline passes (INC-20311 from the prototype)', () => {
    const sla = computeSla({ ...base, status: 'awaiting_analyst' }, sp('2026-10-27T10:00:00'));
    expect(sla.overdue).toBe(true);
    expect(sla.target).toBe('3 business days');
    expect(sla.dueAt).toBe(sp('2026-10-21T14:20:00').toISOString());
  });

  it('is not overdue before the deadline', () => {
    const sla = computeSla({ ...base, status: 'in_progress' }, sp('2026-10-20T10:00:00'));
    expect(sla.overdue).toBe(false);
  });

  it('pauses when the ticket is waiting for the employee or is resolved', () => {
    for (const status of ['awaiting_user', 'resolved', 'closed'] as const) {
      const sla = computeSla({ ...base, status }, sp('2026-10-27T10:00:00'));
      expect(sla).toMatchObject({ paused: true, overdue: false, dueAt: null });
    }
  });
});

describe('canReopen', () => {
  const now = sp('2026-10-27T10:00:00');
  it('allows up to 7 days after it was resolved', () => {
    expect(canReopen({ status: 'resolved', resolvedAt: sp('2026-10-23T10:00:00').toISOString() }, now)).toBe(true);
    expect(canReopen({ status: 'resolved', resolvedAt: sp('2026-10-20T10:00:00').toISOString() }, now)).toBe(true);
  });

  it('refuses after 7 days or if it is not resolved', () => {
    expect(canReopen({ status: 'resolved', resolvedAt: sp('2026-10-20T09:59:00').toISOString() }, now)).toBe(false);
    expect(canReopen({ status: 'closed', resolvedAt: sp('2026-10-26T10:00:00').toISOString() }, now)).toBe(false);
    expect(canReopen({ status: 'resolved', resolvedAt: null }, now)).toBe(false);
  });
});
