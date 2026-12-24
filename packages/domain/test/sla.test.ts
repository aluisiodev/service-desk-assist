import { describe, expect, it } from 'vitest';
import { canReopen, computeDueAt, computeSla, DEFAULT_CALENDAR, supportPolicy } from '../src';

const sp = (isoLocal: string): Date => new Date(`${isoLocal}-03:00`);

describe('computeDueAt', () => {
  it('critical uses clock time (24-hour on-call)', () => {
    expect(computeDueAt('critical', sp('2026-10-31T23:00:00'))).toEqual(sp('2026-11-01T00:00:00'));
  });

  it('high: 4 business hours (example: 09:43 → 13:43)', () => {
    expect(computeDueAt('high', sp('2026-10-27T09:43:00'))).toEqual(sp('2026-10-27T13:43:00'));
  });

  it('low: 5 business days', () => {
    expect(computeDueAt('low', sp('2026-10-27T10:00:00'))).toEqual(sp('2026-11-03T10:00:00'));
  });
});

describe('computeSla', () => {
  const base = { priority: 'medium' as const, slaReferenceAt: sp('2026-10-16T14:20:00').toISOString() };

  it('marks as overdue once the deadline passes (INC-20311)', () => {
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

describe('a ticket across a holiday', () => {
  // Monday 2 November is a holiday; the deadline of "high" is 4 business hours.
  const policy = supportPolicy({ ...DEFAULT_CALENDAR, holidays: ['2026-11-02'] });
  const friday = { priority: 'high' as const, slaReferenceAt: sp('2026-10-30T16:00:00').toISOString() };

  it('nobody is late because of the weekend and the holiday', () => {
    const sla = computeSla({ ...friday, status: 'awaiting_analyst' }, sp('2026-11-02T15:00:00'), policy);
    expect(sla).toMatchObject({ overdue: false, dueAt: sp('2026-11-03T10:00:00').toISOString() });
    expect(computeSla({ ...friday, status: 'awaiting_analyst' }, sp('2026-11-03T10:01:00'), policy).overdue).toBe(true);
  });

  it('an answer from the employee on the holiday starts the clock at the next opening', () => {
    expect(computeSla({ ...friday, status: 'awaiting_user' }, sp('2026-11-02T15:00:00'), policy).paused).toBe(true);
    const answered = { ...friday, slaReferenceAt: sp('2026-11-02T15:00:00').toISOString() };
    const sla = computeSla({ ...answered, status: 'in_progress' }, sp('2026-11-02T15:00:00'), policy);
    expect(sla.dueAt).toBe(sp('2026-11-03T12:00:00').toISOString());
  });

  it('critical does not stop for holidays', () => {
    expect(computeDueAt('critical', sp('2026-11-02T15:00:00'), policy)).toEqual(sp('2026-11-02T16:00:00'));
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
