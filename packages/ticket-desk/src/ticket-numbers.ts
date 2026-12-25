import { normalizeText, ticketNumber } from '@sda/domain';

/** Prefix of systems whose ticket number is only digits: written "#1234" in the chat. */
const DIGITS_ONLY = '#';

/**
 * "ticket 1234" in those systems. Not "a ticket 2 days ago", nor "ticket 14:00".
 */
const AFTER_THE_WORD = String.raw`\b(?:ticket|chamado)(?: (?:number|id|no\.?|n[ºo°]\.?))?:? (\d{1,10})\b(?![:/.,-]\d)(?! (?:min|minutes?|h|hours?|days?|weeks?|months?|years?|times?|of|am|pm|minutos?|horas?|dias?|semanas?|m[eê]s|meses|vezes|de)\b)`;

export const NUMBER_PREFIX_PATTERN = /^(#|[A-Za-z][A-Za-z0-9_]*-?)$/;

/** Ids accepted in a request to the ticket system ("." and "/" at the start could change the address). */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:#-]{0,63}$/;

/** How a question starts when it has no question mark: "any news", "when will…", "is there…". */
const QUESTION_START =
  /^(?:(?:hi|hello|hey|please) )*(?:any (?:news|updates?|progress|eta)|(?:what|when|where|who|why|how)(?: long| much| soon)? (?:is|are|was|will|would|can|could|do|does|did|has|have|should|s)|(?:is|are|was|has|have|did|does|do|will|would|could|can|should) (?:it|this|that|there|you|i|we|they|someone|somebody|anyone|anybody))\b/;

/** The same in Portuguese. "Quando abro o Excel, trava" is information, so "quando" needs a verb about the ticket. */
const QUESTION_START_PT =
  /^(?:(?:oi|ola|bom dia|boa tarde|boa noite|por favor) )*(?:(?:tem )?(?:alguma|algum) (?:novidade|noticia|atualizacao|previsao|retorno|progresso|prazo)|tem (?:novidade|noticia|previsao|prazo|retorno)|quando (?:vai|vao|sera|fica|sai|voces)|qual (?:e|o|a)|quem (?:esta|vai|pode)|como (?:esta|anda|ficou|vai) (?:o|a|isso|esse|este|meu)|cade)\b/;

/** Only asks, so there is no information to save in the ticket. */
const isQuestion = (text: string): boolean =>
  text.split(/(?<=[.!?])\s+/).every((sentence) => {
    const start = normalizeText(sentence);
    return sentence.endsWith('?') || QUESTION_START.test(start) || QUESTION_START_PT.test(start);
  });

/** Recognizes the ticket numbers of the connected system in what the employee writes. */
export interface TicketNumbers {
  /** A number in the format of this system, for examples shown to the employee. */
  readonly example: string;
  /** First ticket number mentioned in the text, already normalized. */
  find(text: string): string | null;
  /** Every ticket number mentioned in the text, already normalized. */
  findAll(text: string): string[];
  /** "INC-20311: new information". Null if it only asks ("INC-20311: any news?"). */
  readComment(text: string): { readonly id: string; readonly body: string } | null;
  /** Choice made in the ticket list: "INC-20311 · Laptop slow…". */
  isSelection(text: string): boolean;
  /** "inc 20311" → "INC-20311". Null if it cannot be a ticket number. */
  normalize(id: string): string | null;
  /** The number as the employee should write it ("#1234" for digits only). */
  written(id: string): string;
}

export function createTicketNumbers(prefixes: readonly string[]): TicketNumbers {
  const first = prefixes[0];
  if (!first) throw new Error('Give at least one ticket number prefix.');
  for (const p of prefixes) {
    if (!NUMBER_PREFIX_PATTERN.test(p)) throw new Error(`Invalid ticket number prefix: "${p}".`);
  }

  // Longest first, so that "INCX" is not read as "INC".
  const words = prefixes.filter((p) => p !== DIGITS_ONLY).sort((a, b) => b.length - a.length);
  const canonical = new Map(words.map((p) => [p.replace('-', '').toLowerCase(), p]));
  const alternatives: string[] = [];
  // A hyphen makes it clear that it is a ticket; without it, "INC 5" could be anything.
  if (words.length > 0) alternatives.push(`\\b(${[...canonical.keys()].join('|')})(?:-(\\d+)|\\s?(\\d{3,}))\\b`);
  const digitsOnly = prefixes.includes(DIGITS_ONLY);
  if (digitsOnly) alternatives.push('(?<![\\w#])#(\\d+)\\b', AFTER_THE_WORD);
  const number = alternatives.join('|');

  const anywhere = new RegExp(number, 'gi');
  const whole = new RegExp(`^(?:${number})$`, 'i');
  const comment = new RegExp(`^\\s*(${number})\\s*[:\\-–]\\s*(.{10,})$`, 'is');
  const selection = /^(\S+) · /;

  const toId = (written: string): string | null => {
    const digits = /\d+$/.exec(written)?.[0];
    if (!digits) return null;
    const word = written.slice(0, -digits.length).replace(/[-\s]/g, '').toLowerCase();
    const prefix = canonical.get(word);
    if (prefix) return prefix + digits;
    return digitsOnly ? digits : null;
  };

  const normalize = (id: string): string | null => {
    const text = id.trim();
    if (whole.test(text)) return toId(text);
    return SAFE_ID.test(text) ? text : null;
  };
  const findAll = (text: string) => [...text.matchAll(anywhere)].flatMap((m) => toId(m[0]) ?? []);

  return {
    example: `${first}20311`,
    find: (text) => findAll(text)[0] ?? null,
    findAll,
    readComment(text) {
      const match = comment.exec(text);
      const id = match?.[1] ? toId(match[1]) : null;
      const body = match?.at(-1)?.trim();
      return id && body && !isQuestion(body) ? { id, body } : null;
    },
    isSelection(text) {
      const id = selection.exec(text)?.[1];
      return id !== undefined && whole.test(ticketNumber(id));
    },
    normalize,
    written: ticketNumber,
  };
}
