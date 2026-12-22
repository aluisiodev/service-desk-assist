/**
 * Business-hours arithmetic.
 *
 * The service desk works Monday to Friday, 8:00 to 18:00 (article "Service desk
 * hours"). Brazil has had no daylight saving time since 2019, so a fixed UTC-3
 * offset is enough and avoids depending on a time zone database at runtime.
 * Public holidays are not considered (see README, trade-offs).
 */

export interface BusinessCalendar {
  /** Offset of the local time zone from UTC, in minutes (São Paulo: -180). */
  readonly utcOffsetMinutes: number;
  /** Local hour when the working day starts (inclusive). */
  readonly startHour: number;
  /** Local hour when the working day ends (exclusive). */
  readonly endHour: number;
  /** Working days, 0 = Sunday … 6 = Saturday. */
  readonly workdays: readonly number[];
}

export const DEFAULT_CALENDAR: BusinessCalendar = {
  utcOffsetMinutes: -180,
  startHour: 8,
  endHour: 18,
  workdays: [1, 2, 3, 4, 5],
};

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** Business minutes in one working day. */
export function businessMinutesPerDay(cal: BusinessCalendar = DEFAULT_CALENDAR): number {
  return (cal.endHour - cal.startHour) * 60;
}

// We work on a "local clock" represented in ms and read with UTC getters.
const toLocalMs = (d: Date, cal: BusinessCalendar): number => d.getTime() + cal.utcOffsetMinutes * MINUTE_MS;
const fromLocalMs = (ms: number, cal: BusinessCalendar): Date => new Date(ms - cal.utcOffsetMinutes * MINUTE_MS);
const startOfDay = (localMs: number): number => Math.floor(localMs / DAY_MS) * DAY_MS;
const isWorkday = (localMs: number, cal: BusinessCalendar): boolean =>
  cal.workdays.includes(new Date(localMs).getUTCDay());
const openAt = (dayMs: number, cal: BusinessCalendar): number => dayMs + cal.startHour * 60 * MINUTE_MS;
const closeAt = (dayMs: number, cal: BusinessCalendar): number => dayMs + cal.endHour * 60 * MINUTE_MS;

/** Moves forward to the next instant within business hours (or stays, if already inside). */
function nextBusinessInstant(localMs: number, cal: BusinessCalendar): number {
  let cursor = localMs;
  for (let guard = 0; guard < 14; guard++) {
    const day = startOfDay(cursor);
    if (isWorkday(cursor, cal)) {
      if (cursor < openAt(day, cal)) return openAt(day, cal);
      if (cursor < closeAt(day, cal)) return cursor;
    }
    cursor = day + DAY_MS;
  }
  throw new Error('Calendar has no working days configured');
}

/** Adds business minutes to a date. If it starts outside business hours, counting begins at the next opening. */
export function addBusinessMinutes(from: Date, minutes: number, cal: BusinessCalendar = DEFAULT_CALENDAR): Date {
  if (!Number.isFinite(minutes) || minutes < 0) {
    throw new RangeError(`invalid minutes: ${minutes}`);
  }
  let cursor = nextBusinessInstant(toLocalMs(from, cal), cal);
  let remaining = minutes * MINUTE_MS;
  for (;;) {
    const available = closeAt(startOfDay(cursor), cal) - cursor;
    if (remaining <= available) return fromLocalMs(cursor + remaining, cal);
    remaining -= available;
    cursor = nextBusinessInstant(closeAt(startOfDay(cursor), cal), cal);
  }
}

/** Business minutes elapsed between two dates (0 if `to` is not after `from`). */
export function businessMinutesBetween(from: Date, to: Date, cal: BusinessCalendar = DEFAULT_CALENDAR): number {
  const a = toLocalMs(from, cal);
  const b = toLocalMs(to, cal);
  if (b <= a) return 0;
  let total = 0;
  for (let day = startOfDay(a); day <= b; day += DAY_MS) {
    if (!isWorkday(day, cal)) continue;
    const overlap = Math.min(closeAt(day, cal), b) - Math.max(openAt(day, cal), a);
    if (overlap > 0) total += overlap;
  }
  return Math.floor(total / MINUTE_MS);
}

/** Is this instant within business hours? */
export function isWithinBusinessHours(at: Date, cal: BusinessCalendar = DEFAULT_CALENDAR): boolean {
  const local = toLocalMs(at, cal);
  return nextBusinessInstant(local, cal) === local;
}
