import { normalizeText } from '@sda/domain';

/**
 * Does the employee ask for a person? It takes a request ("talk to an analyst", "can I have an
 * analyst", "have someone call me", "escalate this"): the word alone in a sentence is not one ("I am
 * a business analyst and…"), and neither is a word that only starts another name ("the human
 * resources portal").
 */
const KIND = '(?:(?:it|support|real|live|actual|human|another) )*';
/** "person" and "agent" are common words, so on their own they only count after "talk to". */
const ANYONE = `${KIND}(?:analyst|human(?: being)?|agent|person|someone|somebody)`;
const ANALYST = `${KIND}(?:analyst|human(?: being)?|(?<=(?:support|real|live|actual|human) )(?:agent|person))`;
/** What can come after the request. Any other word is part of a name: "human resources", "analyst role". */
const END = `(?= (?:${[
  'please|thanks|thank|now|today|here|again|instead|directly|asap|urgently|immediately|right|available|online|free',
  'to|who|that|for|about|because|and|or|but|if|when|since|so|as|on|in|at|from|with|via|by|is|can|could|will|would',
  'help|look|check|call|take|handle|fix|i|you|my|it|this|the|we|our',
].join('|')})\\b|$)`;

/** What an employee escalates: "escalate my privileges" is something else. */
const CASE = `(?:(?:this|that|the|my|our) )?(?:ticket|issue|problem|case|request|incident|matter|conversation|(?:inc|req) \\d+)`;
const ESCALATED = `(?:it|this|that|${CASE})`;

const WHOLE_MESSAGE = new RegExp(`^(?:(?:an?|the) )?${ANYONE}(?: please)?$`);
const REQUESTS = [
  new RegExp(
    `\\b(?:talk|speak|chat|connect me|transfer me|put me through) (?:to|with) (?:(?:an?|the|your) )?${ANYONE}${END}`,
  ),
  new RegExp(
    `\\b(?:${[
      'call|contact|get|get me|give me|send me|find me|want|need|prefer|ask for|(?:would|d) like|is there|let',
      '(?:can|could|may)(?: (?:i|we|you)(?: please)? (?:have|get|see))?',
      '(?:help|support|assistance|answer|reply) (?:from|by)',
    ].join('|')}) (?:an?|the|your) ${ANALYST}${END}`,
  ),
  // "please have an analyst call me", "can someone contact me"
  new RegExp(
    `\\b(?:have|ask|get|want|need|can|could|(?:would|d) like) (?:(?:an?|the) )?${ANYONE} (?:to )?(?:call|phone|ring|contact|reach|email|message) (?:me|us)\\b`,
  ),
  new RegExp(
    `\\b(?:have|ask|get) (?:an?|the|your) ${ANALYST} (?:to )?(?:look|check|help|take|handle|fix|see|review|join|come)\\b`,
  ),
  // "escalate this please", "I want this escalated"
  new RegExp(
    `(?:^|\\b(?:please|just|and|to|(?:can|could|would|will) you) )escalate(?: ${ESCALATED})?(?: (?:to|please|now|today|asap|urgently|immediately|because|as|since|for|it|and)\\b|$)`,
  ),
  new RegExp(
    `\\b${ESCALATED} (?:to be |(?:needs|has|must|should) (?:to )?be )?escalated(?: (?:to|please|now|today|asap)\\b|$)`,
  ),
  // "is there someone I can talk to", "I need a person to speak with"
  new RegExp(
    `\\b${ANYONE} (?:(?:that|who) )?(?:to|(?:i|we) (?:can|could)) (?:talk|speak|chat) (?:to|with)(?: please| about\\b.*)?$`,
  ),
];
const REFUSES =
  /\b(?:do not|don t|never|no) (?:(?:want|need|have|get|ask|like|to|be|talk|speak|chat|with|call|an?|the|it|this|that) )*(?:analyst|human|person|someone|escalated?)\b/;

/** Normalizing removes the punctuation, so the sentence is split first: "I need a human, Excel froze". */
const clausesOf = (text: string): string[] => text.split(/[.,;:!?\n]+/).map(normalizeText);

export function wantsAnalyst(text: string): boolean {
  if (WHOLE_MESSAGE.test(normalizeText(text))) return true;
  return clausesOf(text).some((clause) => !REFUSES.test(clause) && REQUESTS.some((request) => request.test(clause)));
}
