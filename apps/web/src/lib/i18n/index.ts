import { PRIORITY_LABELS, TICKET_STATUS_LABELS } from '@sda/domain';
import { READY_MADE_PT, SCREEN_PT } from './pt';
import { ASSISTANT_PT } from './pt-assistant';

/** Languages of the screens. English is the default and the language of the code. */
export const LANGUAGES = ['en', 'pt'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Chosen with the button on the screens; without it, the default of the company or the browser decides. */
export const LANGUAGE_COOKIE = 'sda_language';

/** Value of <html lang>. */
export const HTML_LANG: Readonly<Record<Language, string>> = { en: 'en', pt: 'pt-BR' };

const isLanguage = (value: string | undefined): value is Language => LANGUAGES.some((l) => l === value);

/**
 * What the person chose, then the default of the company, then the first language of the browser that
 * the screens have: "fr-FR,pt-BR;q=0.8,en;q=0.7" → pt.
 */
export function chooseLanguage(
  chosen: string | undefined,
  acceptLanguage: string | null,
  companyDefault?: Language,
): Language {
  if (isLanguage(chosen)) return chosen;
  if (companyDefault) return companyDefault;
  const wanted = (acceptLanguage ?? '')
    .split(',')
    .map((part) => {
      const [tag = '', ...params] = part.trim().toLowerCase().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      return { language: tag.split('-')[0], weight: q ? Number(q.slice(2)) || 0 : 1 };
    })
    .filter(({ weight }) => weight > 0)
    .sort((a, b) => b.weight - a.weight);
  return wanted.map(({ language }) => language).find(isLanguage) ?? 'en';
}

export type ScreenText = keyof typeof SCREEN_PT;

type Names<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Names<Rest> : never;
type Params<S extends string> = [Names<S>] extends [never] ? [] : [Readonly<Record<Names<S>, string | number>>];

/** A sentence with nothing to fill in, such as a label. */
export type ScreenLabel = { [S in ScreenText]: [Names<S>] extends [never] ? S : never }[ScreenText];

export interface Translator {
  readonly language: Language;
  /** A sentence of the screen, written in English in the code. */
  readonly t: <S extends ScreenText>(text: S, ...params: Params<S>) => string;
  /** A sentence that came ready (a notice, an error, a label). What is not known stays as it is. */
  readonly say: (text: string) => string;
  /** A message of the assistant: each paragraph may be ours (translated) or written by the AI (kept). */
  readonly sayEach: (text: string) => string;
}

const fill = (text: string, values: Readonly<Record<string, string | number>>): string =>
  text.replace(/\{(\w+)\}/g, (whole, name: string) => String(values[name] ?? whole));

const READY_PT: Readonly<Record<string, string>> = { ...READY_MADE_PT, ...ASSISTANT_PT };

/** Labels that also show up in the middle of a sentence: "medium priority". */
const inSentence = (labels: Readonly<Record<string, string>>): ReadonlyMap<string, string> =>
  new Map(Object.values(labels).map((label) => [label.toLowerCase(), READY_PT[label]!.toLowerCase()]));
const STATUSES = inSentence(TICKET_STATUS_LABELS);
const PRIORITIES = inSentence(PRIORITY_LABELS);

/** What each name can stand for, so that a sentence is not taken for another one. */
const PATTERNS: Readonly<Record<string, string>> = {
  // Not a whole sentence: "With another VPN client, it works." is not about a person.
  name: '[^\\n!?;]{0,79}[^\\n!?;.,\\s]',
  status: [...STATUSES.keys()].join('|'),
  priority: [...PRIORITIES.keys()].join('|'),
  number: '\\d+(?:\\.\\d+)?',
  limit: '\\d+%',
  time: '\\d{2}:\\d{2}',
  count: '\\d+',
  percent: '\\d+%',
  group: 'N\\d',
  ticket: '\\S+',
  draft: '\\S+',
  code: '\\S+',
  deadline: '\\d+ (?:business )?(?:minute|hour|day)s?',
};

const TEMPLATES = Object.entries(READY_PT)
  .filter(([english]) => english.includes('{'))
  .map(([english, portuguese]) => {
    // Split keeps the names in the odd positions.
    const source = english
      .split(/\{(\w+)\}/)
      .map((part, i) =>
        i % 2 ? `(?<${part}>${PATTERNS[part] ?? '[\\s\\S]+?'})` : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      )
      .join('');
    return { pattern: new RegExp(`^${source}$`), portuguese };
  });

const UNITS_PT: Readonly<Record<string, readonly [one: string, many: string]>> = {
  minute: ['minuto', 'minutos'],
  hour: ['hora', 'horas'],
  day: ['dia', 'dias'],
  'business minute': ['minuto útil', 'minutos úteis'],
  'business hour': ['hora útil', 'horas úteis'],
  'business day': ['dia útil', 'dias úteis'],
};

/** "4 business hours" → "4 horas úteis" */
const deadlineInPortuguese = (text: string): string =>
  text.replace(/^(\d+) ((?:business )?(?:minute|hour|day))s?$/, (_, amount: string, unit: string) => {
    const [one, many] = UNITS_PT[unit]!;
    return `${amount} ${amount === '1' ? one : many}`;
  });

const MONTHS = 'Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec';
const MONTHS_PT: Readonly<Record<string, string>> = {
  Jan: 'jan',
  Feb: 'fev',
  Mar: 'mar',
  Apr: 'abr',
  May: 'mai',
  Jun: 'jun',
  Jul: 'jul',
  Aug: 'ago',
  Sep: 'set',
  Oct: 'out',
  Nov: 'nov',
  Dec: 'dez',
};

/** "28 Oct, 08:40" → "28 out, 08:40" */
const dateInPortuguese = (text: string): string =>
  text.replace(new RegExp(`^(\\d{2}) (${MONTHS})\\b`), (_, day: string, month: string) => {
    return `${day} ${MONTHS_PT[month.slice(0, 3)]}`;
  });

function sayInPortuguese(text: string): string {
  if (Object.hasOwn(READY_PT, text)) return READY_PT[text]!;
  for (const { pattern, portuguese } of TEMPLATES) {
    const found = pattern.exec(text)?.groups;
    if (!found) continue;
    const values = { ...found };
    if (values.deadline) values.deadline = deadlineInPortuguese(values.deadline);
    if (values.when) values.when = dateInPortuguese(values.when);
    if (values.status) values.status = STATUSES.get(values.status)!;
    if (values.priority) values.priority = PRIORITIES.get(values.priority)!;
    if (values.rest) values.rest = sayInPortuguese(values.rest);
    return fill(portuguese, values);
  }
  return dateInPortuguese(deadlineInPortuguese(text));
}

const TRANSLATORS: Readonly<Record<Language, Translator>> = {
  en: {
    language: 'en',
    t: (text, ...[values]) => (values ? fill(text, values) : text),
    say: (text) => text,
    sayEach: (text) => text,
  },
  pt: {
    language: 'pt',
    t: (text, ...[values]) => (values ? fill(SCREEN_PT[text], values) : SCREEN_PT[text]),
    say: sayInPortuguese,
    sayEach: (text) => text.split('\n\n').map(sayInPortuguese).join('\n\n'),
  },
};

/** Always the same object for a language, so it can be a dependency of a hook. */
export const translator = (language: Language): Translator => TRANSLATORS[language];
