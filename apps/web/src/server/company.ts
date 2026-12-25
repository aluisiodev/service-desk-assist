import {
  DEFAULT_DEADLINES,
  DEFAULT_HANDOFF_DEADLINE,
  parseDeadline,
  supportPolicy,
  type SupportPolicy,
} from '@sda/domain';
import { z } from 'zod';
import { LANGUAGES, type Language } from '../lib/i18n';
import { DEFAULT_TIME_ZONE } from '../lib/time-zone';

/** What changes from one company to another, read from .env. */
export interface Company {
  readonly name: string;
  /** Phone or extension of the support team; without it, the screens do not mention a phone. */
  readonly supportPhone: string | undefined;
  /** Language of the screens until the person chooses another; without it, the browser decides. */
  readonly language: Language | undefined;
  /** Working hours and deadlines. */
  readonly policy: SupportPolicy;
}

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const text = (fallback: string) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() ? v.trim() : fallback), z.string());

const timeZone = text(DEFAULT_TIME_ZONE).refine((zone) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}, 'use a name such as America/Sao_Paulo or Europe/Lisbon');

/** "8-18" or "8:30-17:30" → hours as numbers. */
const hours = text('8-18').transform((v, ctx) => {
  const m = /^(\d{1,2})(?::(\d{2}))? ?- ?(\d{1,2})(?::(\d{2}))?$/.exec(v);
  const at = (hour?: string, minute = '0') => (Number(minute) < 60 ? Number(hour) + Number(minute) / 60 : NaN);
  const startHour = at(m?.[1], m?.[2]);
  const endHour = at(m?.[3], m?.[4]);
  if (m && startHour < endHour && endHour <= 24) return { startHour, endHour };
  ctx.addIssue({ code: 'custom', message: 'use the opening and closing time, such as 8-18 or 8:30-17:30' });
  return z.NEVER;
});

/** "mon-fri" or "mon,wed,sat" → 0 (Sunday) to 6. */
const workdays = text('mon-fri').transform((v, ctx) => {
  const found = new Set<number>();
  for (const part of v.toLowerCase().split(',')) {
    const [from, to = from] = part.split('-').map((d) => DAYS.indexOf(d.trim().slice(0, 3) as (typeof DAYS)[number]));
    if (from === undefined || to === undefined || from < 0 || to < 0 || part.split('-').length > 2) {
      ctx.addIssue({ code: 'custom', message: 'use days such as mon-fri or mon,wed,sat' });
      return z.NEVER;
    }
    for (let day = from; ; day = (day + 1) % 7) {
      found.add(day);
      if (day === to) break;
    }
  }
  return [...found].sort();
});

const holidays = text('')
  .transform((v) =>
    v
      .split(',')
      .map((d) => d.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.iso.date('use dates such as 2026-12-25,2027-01-01')));

const deadline = (fallback: string) =>
  text(fallback).refine((v) => parseDeadline(v) !== null, 'use a deadline such as "1 hour" or "3 business days"');

export const CompanySchema = z
  .object({
    COMPANY_NAME: text('Example Corp'),
    SUPPORT_PHONE: text(''),
    DEFAULT_LANGUAGE: text('').pipe(z.enum(['', ...LANGUAGES], 'use en or pt, or leave it empty')),
    TIME_ZONE: timeZone,
    BUSINESS_HOURS: hours,
    BUSINESS_DAYS: workdays,
    HOLIDAYS: holidays,
    SLA_CRITICAL: deadline(DEFAULT_DEADLINES.critical),
    SLA_HIGH: deadline(DEFAULT_DEADLINES.high),
    SLA_MEDIUM: deadline(DEFAULT_DEADLINES.medium),
    SLA_LOW: deadline(DEFAULT_DEADLINES.low),
    SLA_HANDOFF: deadline(DEFAULT_HANDOFF_DEADLINE),
  })
  .transform((e): Company => ({
    name: e.COMPANY_NAME,
    supportPhone: e.SUPPORT_PHONE || undefined,
    language: e.DEFAULT_LANGUAGE || undefined,
    policy: supportPolicy(
      { timeZone: e.TIME_ZONE, ...e.BUSINESS_HOURS, workdays: e.BUSINESS_DAYS, holidays: e.HOLIDAYS },
      { critical: e.SLA_CRITICAL, high: e.SLA_HIGH, medium: e.SLA_MEDIUM, low: e.SLA_LOW },
      e.SLA_HANDOFF,
    ),
  }));

let cached: Company | undefined;

/** The company of this installation. `env()` already validated it at startup. */
export const company = (): Company => (cached ??= CompanySchema.parse(process.env));

/** 8.5 → "8:30" */
export const describeHour = (hour: number) =>
  `${Math.floor(hour)}:${String(Math.round((hour % 1) * 60)).padStart(2, '0')}`;

/** "Mon–Fri, 8:00–18:00" */
export function describeHours({ workdays: days, startHour, endHour }: SupportPolicy): string {
  const first = days[0] ?? 0;
  const inARow = days.length > 2 && days.every((d, i) => d === first + i);
  const names = inARow ? `${DAY_NAMES[first]}–${DAY_NAMES[days.at(-1)!]}` : days.map((d) => DAY_NAMES[d]).join(', ');
  return `${names}, ${describeHour(startHour)}–${describeHour(endHour)}`;
}
