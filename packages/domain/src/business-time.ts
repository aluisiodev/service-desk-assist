/**
 * Business-hours arithmetic.
 *
 * Each company sets its time zone, working days, hours and holidays (see `SupportPolicy`).
 * Daylight saving time comes from the time zone database of Node.
 */

export interface BusinessCalendar {
  /** IANA name, e.g. "America/Sao_Paulo". */
  readonly timeZone: string;
  /** Local hour when the working day starts (inclusive). 8.5 means 8:30. */
  readonly startHour: number;
  /** Local hour when the working day ends (exclusive). */
  readonly endHour: number;
  /** Working days, 0 = Sunday … 6 = Saturday. */
  readonly workdays: readonly number[];
  /** Local days off, as YYYY-MM-DD. */
  readonly holidays?: readonly string[];
}

export const DEFAULT_CALENDAR: BusinessCalendar = {
  timeZone: 'America/Sao_Paulo',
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

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Local time minus UTC, at this instant. */
function offsetMs(utcMs: number, timeZone: string): number {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, format);
  }
  const p = Object.fromEntries(format.formatToParts(utcMs).map((x) => [x.type, Number(x.value)]));
  const local = Date.UTC(p['year']!, p['month']! - 1, p['day'], p['hour'], p['minute'], p['second']);
  return local - Math.floor(utcMs / 1000) * 1000;
}

// We work on a "local clock" represented in ms and read with UTC getters.
const toLocalMs = (d: Date, cal: BusinessCalendar): number => d.getTime() + offsetMs(d.getTime(), cal.timeZone);
const fromLocalMs = (ms: number, cal: BusinessCalendar): Date => zonedTimeToUtc(ms, cal.timeZone);
/** The instant when the clocks of this time zone show this local time (in ms, as if it were UTC). */
export function zonedTimeToUtc(localMs: number, timeZone: string): Date {
  // The offset depends on the instant we are looking for: the second pass fixes the days when the clock changes.
  const guess = localMs - offsetMs(localMs, timeZone);
  return new Date(localMs - offsetMs(guess, timeZone));
}
const startOfDay = (localMs: number): number => Math.floor(localMs / DAY_MS) * DAY_MS;
const isWorkday = (localMs: number, cal: BusinessCalendar): boolean =>
  cal.workdays.includes(new Date(localMs).getUTCDay()) &&
  !cal.holidays?.includes(new Date(localMs).toISOString().slice(0, 10));
const openAt = (dayMs: number, cal: BusinessCalendar): number => dayMs + cal.startHour * 60 * MINUTE_MS;
const closeAt = (dayMs: number, cal: BusinessCalendar): number => dayMs + cal.endHour * 60 * MINUTE_MS;

/** Moves forward to the next instant within business hours (or stays, if already inside). */
function nextBusinessInstant(localMs: number, cal: BusinessCalendar): number {
  let cursor = localMs;
  for (let guard = 0; guard < 366; guard++) {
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
