import { describe, expect, it } from 'vitest';
import { addBusinessMinutes, businessMinutesBetween, isWithinBusinessHours } from '../src';

/** Creates a date from São Paulo time (UTC-3). */
const sp = (isoLocal: string): Date => new Date(`${isoLocal}-03:00`);

// 2026-10-27 is a Tuesday.
describe('addBusinessMinutes', () => {
  it('adds within the same day', () => {
    expect(addBusinessMinutes(sp('2026-10-27T09:43:00'), 240)).toEqual(sp('2026-10-27T13:43:00'));
  });

  it('continues on the next working day when it goes past 6 PM', () => {
    expect(addBusinessMinutes(sp('2026-10-27T16:00:00'), 240)).toEqual(sp('2026-10-28T10:00:00'));
  });

  it('skips the weekend', () => {
    expect(addBusinessMinutes(sp('2026-10-30T16:00:00'), 240)).toEqual(sp('2026-11-02T10:00:00'));
  });

  it('starts counting at opening time when the origin is outside business hours', () => {
    expect(addBusinessMinutes(sp('2026-10-27T06:00:00'), 30)).toEqual(sp('2026-10-27T08:30:00'));
    expect(addBusinessMinutes(sp('2026-10-31T10:00:00'), 60)).toEqual(sp('2026-11-02T09:00:00'));
    expect(addBusinessMinutes(sp('2026-10-27T19:00:00'), 60)).toEqual(sp('2026-10-28T09:00:00'));
  });

  it('3 business days equal 30 business hours', () => {
    expect(addBusinessMinutes(sp('2026-10-27T14:20:00'), 3 * 600)).toEqual(sp('2026-10-30T14:20:00'));
  });

  it('rejects negative minutes', () => {
    expect(() => addBusinessMinutes(sp('2026-10-27T10:00:00'), -1)).toThrow(RangeError);
  });
});

describe('businessMinutesBetween', () => {
  it('counts only business hours', () => {
    expect(businessMinutesBetween(sp('2026-10-30T17:00:00'), sp('2026-11-02T09:00:00'))).toBe(120);
  });

  it('is zero when the end comes before the start', () => {
    expect(businessMinutesBetween(sp('2026-10-28T10:00:00'), sp('2026-10-27T10:00:00'))).toBe(0);
  });
});

describe('isWithinBusinessHours', () => {
  it('recognizes business hours, evenings and weekends', () => {
    expect(isWithinBusinessHours(sp('2026-10-27T10:00:00'))).toBe(true);
    expect(isWithinBusinessHours(sp('2026-10-27T18:00:00'))).toBe(false);
    expect(isWithinBusinessHours(sp('2026-10-31T10:00:00'))).toBe(false);
  });
});

describe('time zones with daylight saving time', () => {
  const newYork = { timeZone: 'America/New_York', startHour: 9, endHour: 17, workdays: [1, 2, 3, 4, 5] };

  it('keeps the local opening hours when the clock changes', () => {
    // Friday 16:00 (UTC-4) + 2 business hours = Monday 10:00, already in UTC-5 (clocks change on 2026-11-01).
    expect(addBusinessMinutes(new Date('2026-10-30T16:00:00-04:00'), 120, newYork)).toEqual(
      new Date('2026-11-02T10:00:00-05:00'),
    );
    expect(isWithinBusinessHours(new Date('2026-11-02T09:00:00-05:00'), newYork)).toBe(true);
    expect(isWithinBusinessHours(new Date('2026-11-02T08:59:00-05:00'), newYork)).toBe(false);
  });

  it('skips holidays', () => {
    const cal = { ...newYork, holidays: ['2026-11-26'] };
    expect(addBusinessMinutes(new Date('2026-11-25T16:30:00-05:00'), 60, cal)).toEqual(
      new Date('2026-11-27T09:30:00-05:00'),
    );
  });
});
