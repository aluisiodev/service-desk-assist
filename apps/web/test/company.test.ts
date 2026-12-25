import { computeDueAt, handoffDueAt, handoffTargetLabel, isWithinBusinessHours } from '@sda/domain';
import { describe, expect, it } from 'vitest';
import { CompanySchema, describeHours } from '@/server/company';

const problems = (env: object) => CompanySchema.safeParse(env).error?.issues.map((i) => i.path[0]);

describe('company settings', () => {
  it('without variables, keeps the rules of the sample company', () => {
    const { name, supportPhone, policy } = CompanySchema.parse({});
    expect({ name, supportPhone }).toEqual({ name: 'Example Corp', supportPhone: undefined });
    expect(describeHours(policy)).toBe('Mon–Fri, 8:00–18:00');
    expect(policy.sla).toMatchObject({
      critical: { clock: 'calendar', minutes: 60, label: '1 hour' },
      high: { clock: 'business', minutes: 240, label: '4 business hours' },
      medium: { clock: 'business', minutes: 1800 },
      low: { clock: 'business', minutes: 3000 },
    });
  });

  it('own hours, days, holidays and deadlines', () => {
    const { policy } = CompanySchema.parse({
      TIME_ZONE: 'Europe/Lisbon',
      BUSINESS_HOURS: '8:30-17:30',
      BUSINESS_DAYS: 'mon-thu,sat',
      HOLIDAYS: '2026-10-28, 2026-12-25',
      SLA_HIGH: '1 business day',
    });
    expect(describeHours(policy)).toBe('Mon, Tue, Wed, Thu, Sat, 8:30–17:30');
    // Tuesday 27 at noon in Lisbon; Wednesday 28 is a holiday.
    expect(computeDueAt('high', new Date('2026-10-27T12:00:00Z'), policy)).toEqual(new Date('2026-10-29T12:00:00Z'));
    expect(isWithinBusinessHours(new Date('2026-10-28T12:00:00Z'), policy)).toBe(false);
  });

  it('the wait for an analyst in the chat follows the deadlines of the company', () => {
    const at = new Date('2026-10-27T17:00:00Z'); // Tuesday, 14:00 in São Paulo
    const defaults = CompanySchema.parse({}).policy;
    expect(handoffDueAt('critical', at, defaults)).toEqual(new Date('2026-10-27T18:00:00Z'));
    expect(handoffDueAt('employee_request', at, defaults)).toEqual(new Date('2026-10-27T19:00:00Z'));
    expect(handoffTargetLabel('employee_request', defaults)).toBe('2 business hours');

    const { policy } = CompanySchema.parse({ SLA_CRITICAL: '15 minutes', SLA_HANDOFF: '1 business day' });
    expect(handoffDueAt('critical', at, policy)).toEqual(new Date('2026-10-27T17:15:00Z'));
    expect(handoffTargetLabel('critical', policy)).toBe('15 minutes');
    expect(handoffDueAt('overdue', at, policy)).toEqual(new Date('2026-10-28T17:00:00Z'));
    expect(handoffTargetLabel('overdue', policy)).toBe('1 business day');
  });

  it('language of the screens: empty follows the browser', () => {
    expect(CompanySchema.parse({ DEFAULT_LANGUAGE: '' }).language).toBeUndefined();
    expect(CompanySchema.parse({ DEFAULT_LANGUAGE: 'pt' }).language).toBe('pt');
    expect(problems({ DEFAULT_LANGUAGE: 'portuguese' })).toEqual(['DEFAULT_LANGUAGE']);
  });

  it('names the variable that is wrong', () => {
    expect(problems({ TIME_ZONE: 'Mars/Olympus' })).toEqual(['TIME_ZONE']);
    for (const v of ['18-8', '8-25', '8:75-18', 'always'])
      expect(problems({ BUSINESS_HOURS: v })).toEqual(['BUSINESS_HOURS']);
    for (const v of ['seg-sex', 'mon-wed-fri', ',']) expect(problems({ BUSINESS_DAYS: v })).toEqual(['BUSINESS_DAYS']);
    expect(problems({ HOLIDAYS: '25/12/2026' })).toEqual(['HOLIDAYS']);
    for (const v of ['4', '0 hours', 'soon']) {
      expect(problems({ SLA_HIGH: v })).toEqual(['SLA_HIGH']);
      expect(problems({ SLA_HANDOFF: v })).toEqual(['SLA_HANDOFF']);
    }
  });
});
