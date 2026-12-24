import { normalizeText } from '@sda/domain';

/** Prefix of systems whose ticket number is only digits: written "#1234" in the chat. */
const DIGITS_ONLY = '#';

export const NUMBER_PREFIX_PATTERN = /^(#|[A-Za-z][A-Za-z0-9_]*-?)$/;

/** Ids accepted in a request to the ticket system ("." and "/" at the start could change the address). */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:#-]{0,63}$/;

/** How a question starts when it has no question mark: "any news", "when will…", "is there…". */
const QUESTION_START =
  /^(?:(?:hi|hello|hey|please) )*(?:any (?:news|updates?|progress|eta)|(?:what|when|where|who|why|how)(?: long| much| soon)? (?:is|are|was|will|would|can|could|do|does|did|has|have|should|s)|(?:is|are|was|has|have|did|does|do|will|would|could|can|should) (?:it|this|that|there|you|i|we|they|someone|somebody|anyone|anybody))\b/;

/** Only asks, so there is no information to save in the ticket. */
const isQuestion = (text: string): boolean =>
  text
    .split(/(?<=[.!?])\s+/)
    .every((sentence) => sentence.endsWith('?') || QUESTION_START.test(normalizeText(sentence)));

/** Recognizes the ticket numbers of the connected system in what the employee writes. */
export interface TicketNumbers {
  /** A number in the format of this system, for examples shown to the employee. */
  readonly example: string;
  /** First ticket number mentioned in the text, already normalized. */
  find(text: string): string | null;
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
  if (digitsOnly) alternatives.push('(?<![\\w#])#(\\d+)\\b');
  const number = alternatives.join('|');

  const anywhere = new RegExp(number, 'i');
  const whole = new RegExp(`^(?:${number})$`, 'i');
  const comment = new RegExp(`^\\s*(${number})\\s*[:\\-–]\\s*(.{10,})$`, 'is');
  const selection = /^(\S+) · /;

  const toId = (written: string): string | null => {
    const digits = /\d+$/.exec(written)?.[0];
    if (!digits) return null;
    if (written.startsWith(DIGITS_ONLY)) return digits;
    const word = written.slice(0, -digits.length).replace(/[-\s]/g, '').toLowerCase();
    const prefix = canonical.get(word);
    return prefix ? prefix + digits : null;
  };

  const normalize = (id: string): string | null => {
    const text = id.trim();
    if (whole.test(text)) return toId(text);
    return SAFE_ID.test(text) ? text : null;
  };
  const written = (id: string) => (digitsOnly && /^\d+$/.test(id) ? DIGITS_ONLY + id : id);

  return {
    example: `${first}20311`,
    find(text) {
      const match = anywhere.exec(text)?.[0];
      return match ? toId(match) : null;
    },
    readComment(text) {
      const match = comment.exec(text);
      const id = match?.[1] ? toId(match[1]) : null;
      const body = match?.at(-1)?.trim();
      return id && body && !isQuestion(body) ? { id, body } : null;
    },
    isSelection(text) {
      const id = selection.exec(text)?.[1];
      return id !== undefined && whole.test(written(id));
    },
    normalize,
    written,
  };
}
