import { computeDueAt, isWithinBusinessHours } from '@sda/domain';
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

  it('names the variable that is wrong', () => {
    expect(problems({ TIME_ZONE: 'Mars/Olympus' })).toEqual(['TIME_ZONE']);
    for (const v of ['18-8', '8-25', '8:75-18', 'always'])
      expect(problems({ BUSINESS_HOURS: v })).toEqual(['BUSINESS_HOURS']);
    for (const v of ['seg-sex', 'mon-wed-fri', ',']) expect(problems({ BUSINESS_DAYS: v })).toEqual(['BUSINESS_DAYS']);
    expect(problems({ HOLIDAYS: '25/12/2026' })).toEqual(['HOLIDAYS']);
    for (const v of ['4', '0 hours', 'soon']) expect(problems({ SLA_HIGH: v })).toEqual(['SLA_HIGH']);
  });
});
