import { translator, type Language } from '../src/lib/i18n';

/**
 * Which language a text of the AI is in, by its small words, which every sentence has and which
 * the two languages do not share ("a", "as", "do", "no" and "me" are in both, so they do not count).
 *
 * It accuses only when it is clear. "OK" or "Outlook" are neither, and a Portuguese sentence with
 * the English title of an article is still Portuguese.
 */
const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));
const SMALL_WORDS: Readonly<Record<Language, ReadonlySet<string>>> = {
  en: words(
    'the is are was were be been you your it this that these those of and to for with from in on at by or if not can could will would should have has had i we they what which who how when where there an my our please does did but so any still after before',
  ),
  pt: words(
    'o e é os um uma de da dos das em na nos nas ao aos à que não você seu sua seus suas isso isto este esta esse essa para pra por com foi está estão são ser ou se mais já eu meu minha posso pode qual quais quem como quando onde quer há também ainda só até mas sobre',
  ),
};

/** Names of screens and messages are quoted as they are; addresses are in no language ("example.com"). */
const NOT_PROSE = /"[^"\n]*"|“[^”\n]*”|«[^»\n]*»|https?:\/\/\S+|\S+@\S+|\S+\.\S+/g;

export function languageOf(text: string): Language | null {
  const all =
    text
      .replace(NOT_PROSE, ' ')
      .toLowerCase()
      .match(/\p{L}+/gu) ?? [];
  const count = (language: Language) => all.filter((w) => SMALL_WORDS[language].has(w)).length;
  const [en, pt] = [count('en'), count('pt')];
  if (en >= 2 && en >= 2 * pt) return 'en';
  if (pt >= 2 && pt >= 2 * en) return 'pt';
  return null;
}

/** Sentences of ours are stored in English and translated on the screen: they are not the model's. */
const { say } = translator('pt');
const isOurs = (paragraph: string) => say(paragraph) !== paragraph;

/** "INC-20311: Laptop is slow after the update": the title of a ticket stays as it was written. */
const TICKET_LINE = /^\W*[A-Z]{2,}-\d+\s*[:(–—-]/;

/** One paragraph in the other language is enough: "Vou verificar.\n\nWho is affected by this?" */
export const inWrongLanguage = (text: string, expected: Language): boolean =>
  text
    .split(/\n+/)
    .filter((paragraph) => !TICKET_LINE.test(paragraph) && !isOurs(paragraph.trim()))
    .some((paragraph) => ![null, expected].includes(languageOf(paragraph)));
