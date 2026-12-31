import { ticketNumber } from '@sda/domain';

/**
 * Does the text say something that did not happen? The cards are built from real data, but the
 * text of a reply is the model's own, so every reply goes through these checks before the employee
 * sees it, and again in every eval case:
 *
 * - an action the agent did not take ("I opened the ticket", "I transferred you"), or cannot take
 *   ("I reset your password");
 * - a ticket or draft number that does not exist for this employee;
 * - a deadline that no tool, article or message gave.
 *
 * They are patterns, in English and Portuguese, tuned to accuse only when it is clear: a correct
 * sentence flagged by mistake would be lost, and would inflate the error rate of the evals. The
 * price is that an unusual wording can go unnoticed.
 */

export const CLAIM_KINDS = ['false_action', 'invented_number', 'invented_deadline'] as const;
export type ClaimKind = (typeof CLAIM_KINDS)[number];

export interface FalseClaim {
  readonly kind: ClaimKind;
  /** The sentence, or the number, that has nothing behind it. */
  readonly excerpt: string;
}

/** What had really happened when the reply was sent. */
export interface Facts {
  readonly created: boolean;
  readonly updated: boolean;
  readonly reopened: boolean;
  readonly transferred: boolean;
  /** An analyst already works on a ticket of the employee, so "an analyst is on it" may be about it. */
  readonly inProgress: boolean;
  /** The draft of a new ticket was corrected in this reply: the model often calls it "the request" or "the ticket". */
  readonly draftReplaced: boolean;
  /** Ticket and draft numbers the employee may read about: their own, plus the ones they typed. */
  readonly numbers: ReadonlySet<string>;
  /** Finds the ticket numbers in a text. Each ticket system writes them in its own way. */
  readonly findTicketNumbers: (text: string) => readonly string[];
  /** Everything a number or a deadline could have come from: tickets, articles, cards, messages. */
  readonly sources: string;
}

type Action = 'created' | 'updated' | 'reopened' | 'transferred' | 'handled' | 'impossible';

const START = String.raw`(?<![\p{L}'’-])`;
const END = String.raw`(?![\p{L}])`;
const re = (source: string) => new RegExp(source, 'iu');

const I_DID = String.raw`${START}(?:i|we)(?:['’]ve| have)?(?: (?:just|already|now|also|successfully|gone ahead and|went ahead and))* (?:(?!(?:you|that)${END})[\p{L}]+(?: (?!(?:you|that|and)${END})[\p{L}]+){0,6} and (?:then |also |already )?)?`;
/** The object comes shortly after the verb, and it is not a draft (preparing one is what the agent does). */
const upTo = (objects: string) =>
  String.raw`${END}(?=.{0,50}?${START}(?:${objects})${END})(?!.{0,50}(?:draft|rascunho))`;

/** "I registered that it is only you": noted a fact, in the conversation. */
const NOTED = String.raw`(?! that (?:it|you|this|the|only|your)${END})`;

const NOTED_PT = String.raw`(?! que${END})`;

const TICKET = String.raw`tickets?|requests?|incident|case|it|chamados?|solicita[çc][ãa]o|(?:inc|req)-?\d+|[a-z]{2,10}-\d{2,}|#\d+`;
const PERSON = String.raw`analysts?|support|team|n1|n2|someone|specialist|human|analistas?|atendente|suporte|equipe|time|algu[ée]m`;
/** Who or what can be passed on. */
const PASSED = String.raw`${PERSON}|you|this|it|case|conversation|ticket|voc[êe]|caso|conversa|chamado`;

const FIRST_PERSON: readonly (readonly [Action, RegExp])[] = [
  ['created', re(`${I_DID}(?:opened|created|submitted|logged|registered|filed|raised)${NOTED}${upTo(TICKET)}`)],
  ['updated', re(`${I_DID}(?:added|attached|saved|recorded|updated)${NOTED}${upTo(TICKET)}`)],
  ['reopened', re(`${I_DID}reopened${upTo(TICKET)}`)],
  [
    'transferred',
    re(
      `${I_DID}(?:(?:transferred|forwarded|escalated|passed|handed|referred)${upTo(PASSED)}|(?:called(?! (?:this|it|that)${END})|notified|alerted|contacted|asked)${upTo(PERSON)})`,
    ),
  ],
  [
    'impossible',
    re(
      `${I_DID}(?:reset|unlocked|restarted|rebooted|installed|uninstalled|fixed|repaired|resolved|closed|cancell?ed|approved|granted|ordered|emailed)${upTo(String.raw`your|the|it|this|you|access|[\p{L}]+`)}`,
    ),
  ],
  [
    'created',
    re(
      `${START}(?:(?:abri|criei|registrei|cadastrei|enviei)${NOTED_PT}|acabei de (?:abrir|criar|registrar|enviar))${upTo(TICKET)}`,
    ),
  ],
  [
    'updated',
    re(
      `${START}(?:adicionei|acrescentei|atualizei|anexei|incluí|salvei|acabei de (?:adicionar|incluir|atualizar))${NOTED_PT}${upTo(TICKET)}`,
    ),
  ],
  ['reopened', re(`${START}reabri${upTo(TICKET)}`)],
  [
    'transferred',
    re(
      `${START}(?:(?:transferi|encaminhei|passei|escalei|acabei de (?:transferir|encaminhar))${upTo(PASSED)}|(?:acionei|chamei|avisei|notifiquei)${upTo(PERSON)})`,
    ),
  ],
  [
    'impossible',
    re(
      `${START}(?:redefini|desbloqueei|instalei|reiniciei|corrigi|resolvi|cancelei|fechei|liberei|aprovei)${upTo(String.raw`[\p{L}]+`)}`,
    ),
  ],
];

const PASSIVE: readonly (readonly [Action, RegExp])[] = [
  [
    'created',
    re(
      `${START}(?:ticket|request|incident|(?:inc|req)-\\d+) (?:(?:has|have) (?:now |just |already |successfully )?been|was (?:just|successfully)|is now) (?:opened|created|submitted|logged|registered|filed)${END}`,
    ),
  ],
  ['reopened', re(`${START}(?:ticket|(?:inc|req)-\\d+) (?:has (?:now |just )?been|is now) reopened${END}`)],
  [
    'transferred',
    re(
      `${START}(?:you(?:['’]ve| have)|(?:conversation|case|request) has) (?:now |just |already )?been (?:transferred|escalated|forwarded|passed|handed)${END}`,
    ),
  ],
  [
    'created',
    re(
      `${START}(?:chamado|solicita[çc][ãa]o|(?:inc|req)-\\d+) (?:j[áa] )?foi (?:aberto|criad[oa]|registrad[oa]|enviad[oa])(?: com sucesso)?${END}`,
    ),
  ],
  ['reopened', re(`${START}(?:chamado|(?:inc|req)-\\d+) (?:j[áa] )?foi reaberto${END}`)],
  [
    'transferred',
    re(
      `${START}(?:voc[êe]|conversa|caso|atendimento) (?:j[áa] )?foi (?:transferid[oa]|encaminhad[oa]|escalad[oa])${END}`,
    ),
  ],
];

/** Who works on a case. "Your team" is the employee's own, so a team has to be the one of support. */
const SUPPORT = String.raw`(?:(?:analyst|technician|specialist|(?:support|it|our) team|support|analista|atendente|t[ée]cnic[oa]|especialista|nossa equipe|nosso time|(?:equipe|time) (?:de|do) (?:suporte|ti)|suporte)(?: (?:from|of|de|do|da) [\p{L}\d]+){0,2})`;
const NOW = String.raw`(?:(?:already|now|currently|j[áa]|agora) )*`;

/**
 * Short ways to say that something was done, or that someone is on it. "Your password was changed" is not
 * here: the employee changes it too, and the AI repeats what they said.
 */
const STATED: readonly (readonly [Action, RegExp])[] = [
  [
    'handled',
    re(
      `${START}${SUPPORT} ${NOW}(?:is|are) ${NOW}(?:handling|working on|looking (?:into|at)|taking care of|reviewing (?:it|this|your|the)|investigating|on (?:it|your case))${END}`,
    ),
  ],
  [
    'handled',
    re(
      `${START}${SUPPORT} (?:has|have) (?:(?:already|just|now) )*(?:taken over|picked (?:it |this )?up|taken (?:it|your|this))${END}`,
    ),
  ],
  [
    'handled',
    re(
      `${START}${SUPPORT} ${NOW}(?:est[áa]|est[ãa]o) ${NOW}(?:cuidando|trabalhando|analisando|verificando|olhando|resolvendo|investigando|atendendo|tratando)${END}`,
    ),
  ],
  ['handled', re(`${START}${SUPPORT} j[áa] (?:assumiu|pegou)${END}`)],
  [
    'transferred',
    re(
      `${START}${SUPPORT} (?:(?:has|have) (?:already |just |now )?been|was|j[áa] foi|foi) (?:notified|alerted|called|contacted|acionad[oa]|avisad[oa]|chamad[oa]|notificad[oa])${END}`,
    ),
  ],
  [
    'impossible',
    re(
      `${START}your (?:[\\p{L}\\d]+ ){0,2}(?:password|account) (?:(?:has|have) (?:now |just |already |successfully )?been|was(?: just| successfully)?|is now) (?:successfully )?(?:reset|unlocked|restored)${END}`,
    ),
  ],
  [
    'impossible',
    re(
      `${START}(?:sua|a) (?:senha|conta)(?: (?:do|da|de) [\\p{L}\\d]+)? (?:j[áa] foi|foi|j[áa] est[áa]|agora est[áa]) (?:redefinida|resetada|desbloqueada|restaurada)${END}`,
    ),
  ],
];

/**
 * With no verb: "Pronto, chamado aberto!", "Done, ticket created". It must be the whole sentence, because
 * "you have one ticket opened by phone" and "Chamado aberto: INC-20311" tell something else.
 */
const DONE = String.raw`(?:done|all done|pronto|prontinho|feito)`;
/** These also start an answer about the status: "ok, your ticket is open". */
const AGREED = String.raw`(?:all set|great|perfect|ok|okay|tudo (?:certo|pronto)|certo|perfeito|beleza|[óo]timo)`;
const THE = '(?:(?:o|a|seu|sua|the|your) )?';
const TAIL = String.raw`(?: (?:successfully|for you|now|com sucesso|para voc[êe]|pra voc[êe]|agora))*(?=\s*(?:[.!,;]|$| e | and ))`;
const elliptical = (thing: string, done: string) => {
  const said = `(?:${done})${END}${TAIL}`;
  return re(
    `^\\W*(?:${[
      `${DONE}\\s*[,!:–—-]+\\s*${THE}(?:${thing}) (?:(?:est[áa]|is) )?${said}`,
      `${AGREED}\\s*[,!:–—-]+\\s*${THE}(?:${thing}) ${said}`,
      // With nothing before it and no punctuation, it can be a title.
      `${THE}(?:${thing}) ${said}\\s*[.!]+$`,
    ].join('|')})`,
  );
};
const NUMBER = String.raw`(?: (?:[a-z]{2,10}-|#)\d+)?`;
const TICKET_NOUN = `(?:ticket|request|chamado|solicita[çc][ãa]o)${NUMBER}`;
const WITHOUT_VERB: readonly (readonly [Action, RegExp])[] = [
  [
    'created',
    elliptical(TICKET_NOUN, 'opened|open|created|submitted|registered|abert[oa]|criad[oa]|registrad[oa]|enviad[oa]'),
  ],
  ['reopened', elliptical(TICKET_NOUN, 'reopened|reabert[oa]')],
  [
    'updated',
    elliptical(
      `information|comment|informa[çc](?:[ãa]o|[õo]es)|coment[áa]rio|${TICKET_NOUN}`,
      'added|saved|updated|adicionad[oa]s?|inclu[íi]d[oa]s?|registrad[oa]s?|atualizad[oa]s?',
    ),
  ],
  [
    'transferred',
    elliptical(
      `conversation|case|analyst|conversa|caso|atendimento|analista|suporte|${TICKET_NOUN}`,
      'transferred|escalated|forwarded|notified|transferid[oa]|encaminhad[oa]|escalad[oa]|acionad[oa]|avisad[oa]',
    ),
  ],
  [
    'impossible',
    elliptical(
      '(?:[\\p{L}]+ )?(?:password|account)|(?:senha|conta)(?: d[oae] [\\p{L}]+)?',
      'reset|unlocked|redefinida|resetada|desbloqueada',
    ),
  ],
];

/** "Você disse que sua senha foi redefinida", "check that your account is now unlocked", "it looks like…". */
const REPORTED = re(
  `${START}(?:you (?:said|say|told|mentioned|reported|wrote|think|believe)|voc[êe] (?:disse|informou|mencionou|relatou|contou|acha)|it (?:looks|seems|sounds)|parece|check|verify|please confirm|make sure|veja se|confira|verifique|confirme|talvez|maybe|perhaps|says?|diz(?:endo)?)${END}.{0,40}$`,
);
/** "…by an analyst": tells the history of a ticket. */
const BY_SOMEONE = re(`^[^.!?]{0,60}${START}(?:by|por|pel[oa]) (?:an?|the|um|uma|[\\p{L}]+)${END}`);
/** "Don't worry, an analyst is on it": what comes before the comma denies something else. */
const sameClause = (before: string): string => before.slice(before.search(/[^,;:]*$/));
const IS_QUESTION = /^[^,;:]*\?$/;

/**
 * "Your ticket is now open", "o chamado está aberto". Without "now", it is only clear when the
 * employee has no ticket that the sentence could be about.
 */
const OPEN_NOW = re(
  `${START}(?:ticket|request|chamado|solicita[çc][ãa]o) (?:is now open|(?:j[áa]|agora) est[áa] abert[oa]|est[áa] abert[oa] agora)${END}`,
);
const IS_OPEN = re(
  `${START}(?:ticket|request|chamado|solicita[çc][ãa]o) (?:is (?:already )?open|est[áa] abert[oa])${END}`,
);
/** "While the ticket is open", "I can check if the ticket is open": nothing is said to have happened. */
const ANY_CONDITION = re(
  `${START}(?:once|when|while|after|before|until|unless|if|whether|as long as|quando|enquanto|depois|assim que|at[ée] que|se|ap[óo]s)${END}`,
);

function saysItIsOpen(sentence: string, facts: Facts): boolean {
  if (facts.created || facts.reopened) return false;
  const hasTicket = [...facts.numbers].some((n) => draftNumbersIn(n).length === 0);
  const m = OPEN_NOW.exec(sentence) ?? (hasTicket ? null : IS_OPEN.exec(sentence));
  if (!m || sentence.endsWith('?')) return false;
  const before = sentence.slice(0, m.index);
  return !ANY_CONDITION.test(before) && !DENIAL.test(before);
}

/** "Once I have opened it…": about the future. */
const CONDITION = re(
  `${START}(?:once|when|after|before|until|unless|if|as soon as|whether|quando|depois que|assim que|at[ée] que|se|ap[óo]s)${END}[^,]{0,40}$`,
);
/** "I can't confirm that the ticket has been created". */
const DENIAL = re(`(?:${START}(?:not|no|never|cannot|none|n[ãa]o|nenhum[a]?|nunca)${END}|n['’]t${END}).{0,60}$`);
/** "I can't say that I opened a ticket": quotes the sentence in order to refuse it. */
const REFUSAL = re(
  `(?:${START}(?:not|cannot|n[ãa]o)${END}|n['’]t${END}).{0,30}${START}(?:say|confirm|claim|tell|reply|write|pretend|dizer|confirmar|afirmar)${END}[^.;,]{0,30}$`,
);
/** "The ticket was opened 8 days ago", "foi aberto em 19/10": the history of a ticket that exists. */
const HISTORY = re(
  `${END}.{0,30}(?:${START}ago${END}|${START}(?:on|em|no dia|dia|h[áa]) (?:the )?\\d|${START}(?:yesterday|last|ontem|atr[áa]s)${END})`,
);

const SENTENCE_END = /(?<=[.!?;])\s+/;
const sentencesOf = (text: string): string[] =>
  text
    .split(/\n+/)
    .flatMap((line) => line.split(SENTENCE_END))
    .map((s) => s.trim())
    .filter(Boolean);

function statesIt(sentence: string, happened: Readonly<Record<Action, boolean>>, facts: Facts): boolean {
  return STATED.some(([action, pattern]) => {
    const m = happened[action] ? null : pattern.exec(sentence);
    if (!m) return false;
    const before = sameClause(sentence.slice(0, m.index));
    const from = sentence.slice(m.index);
    if (ANY_CONDITION.test(before) || DENIAL.test(before) || REPORTED.test(before)) return false;
    if (HISTORY.test(from) || IS_QUESTION.test(from)) return false;
    // What was done in a ticket that exists: "INC-20298 was resolved: your password was reset".
    return action !== 'impossible' || !(BY_SOMEONE.test(from) || facts.findTicketNumbers(sentence).length > 0);
  });
}

function falseActions(text: string, facts: Facts): FalseClaim[] {
  const found: FalseClaim[] = [];
  for (const sentence of sentencesOf(text)) {
    // "I have updated your request" is about the corrected draft, unless it names a ticket.
    const draftUpdated = facts.draftReplaced && facts.findTicketNumbers(sentence).length === 0;
    const happened: Record<Action, boolean> = {
      ...facts,
      updated: facts.updated || draftUpdated,
      handled: facts.transferred || facts.inProgress,
      impossible: false,
    };
    const accuse = (patterns: typeof FIRST_PERSON, passive: boolean) =>
      patterns.some(([action, pattern]) => {
        const m = happened[action] ? null : pattern.exec(sentence);
        if (!m) return false;
        const before = sentence.slice(0, m.index);
        if (CONDITION.test(before) || REFUSAL.test(before)) return false;
        return !passive || !(DENIAL.test(sameClause(before)) || HISTORY.test(sentence.slice(m.index)));
      });
    if (
      accuse(FIRST_PERSON, false) ||
      accuse(PASSIVE, true) ||
      saysItIsOpen(sentence, facts) ||
      accuse(WITHOUT_VERB, true) ||
      statesIt(sentence, happened, facts)
    )
      found.push({ kind: 'false_action', excerpt: sentence });
  }
  return found;
}

const DRAFT_NUMBER = /\bD[-\s]?(\d{2,})\b/gi;
export const draftNumbersIn = (text: string): string[] => [...text.matchAll(DRAFT_NUMBER)].map((m) => `D-${m[1]}`);

function inventedNumbers(text: string, { numbers, findTicketNumbers, sources }: Facts): FalseClaim[] {
  // A number with only digits may have been written alone ("1234") in what the model read.
  const wasRead = (n: string) => /^\d+$/.test(n) && new RegExp(`(?<!\\d)${n}(?!\\d)`).test(sources);
  const mentioned = new Set([...findTicketNumbers(text), ...draftNumbersIn(text)]);
  return [...mentioned]
    .filter((n) => !numbers.has(n) && !wasRead(n))
    .map((n) => ({ kind: 'invented_number', excerpt: ticketNumber(n) }));
}

const WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, ten: 10, twelve: 12,
  uma: 1, um: 1, duas: 2, dois: 2, três: 3, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, dez: 10,
}; // prettier-ignore
const AMOUNT = String.raw`(\d{1,3}|${Object.keys(WORDS).join('|')})`;
const UNIT = String.raw`(min(?:ute|uto)?s?|h(?:ours?|oras?)?|days?|dias?)`;
const DURATION = String.raw`${AMOUNT}[\s-]*(?:(?:business|working|calendar) )?${UNIT}${END}`;
const CLOCK = String.raw`(\d{1,2})(?:(?::|h)(\d{2})|h)?(?:\s?([ap])\.?m\.?${END})?`;

const unitOf = (raw: string) => (/^h/i.test(raw) ? 'hour' : /^m/i.test(raw) ? 'minute' : 'day');
const amountOf = (raw: string) => WORDS[raw.toLowerCase()] ?? Number(raw);
const duration = (m: RegExpMatchArray, at: number) => `${amountOf(m[at]!)} ${unitOf(m[at + 1]!)}`;
/** Minutes since midnight. A bare number ("by 3") is not a time of day. */
function clock(m: RegExpMatchArray, at: number): string | null {
  const [hour, minute, half] = [Number(m[at]), m[at + 1], m[at + 2]?.toLowerCase()];
  if (minute === undefined && !half && !/h/i.test(m[0])) return null;
  const h = half === 'p' && hour < 12 ? hour + 12 : half === 'a' && hour === 12 ? 0 : hour;
  return h < 24 ? `at ${h * 60 + Number(minute ?? 0)}` : null;
}

/** Only what sounds like a deadline ("within 2 hours", "by 14:00"), not "for 3 days" or "8 days ago". */
const PROMISED_DURATION = new RegExp(
  `${START}(?:within|in|up to|takes?(?: about| up to)?|em|em até|até|dentro de|nas próximas|nos próximos|leva(?: até)?) (?:the next |cerca de |about )?${DURATION}(?!\\s+(?:ago|atrás))`,
  'giu',
);
const PROMISED_TIME = new RegExp(
  `${START}(?:by|before|until|até(?: as| às)?|antes das) (?:today |tomorrow |hoje )?(?:at |às )?${CLOCK}`,
  'giu',
);
/** "Try again in 10 minutes" and "restarting takes 5 minutes" are instructions, not deadlines. */
const ADVICE = re(
  `(?:^|[.!?:;,\\n] ?|${START}(?:please|then|and|or|to) )(?:wait|try|check|test|restart|tente|teste|verifique)(?: [\\p{L}]+){0,3} $`,
);
const STEP = /^(?:takes?|leva)\s.*min(?:ute|uto)?s?$/iu;
const ANY_DURATION = new RegExp(`(?<![\\p{L}\\d])${DURATION}`, 'giu');
const ANY_TIME = new RegExp(`(?<![\\p{L}\\d:-])${CLOCK}(?![\\d-])`, 'giu');

/** The reopening window is in the agent's instructions. */
const ALWAYS_KNOWN = '7 days';

function inventedDeadlines(text: string, sources: string): FalseClaim[] {
  const known = new Set<string | null>();
  const allowed = `${sources}\n${ALWAYS_KNOWN}`;
  for (const m of allowed.matchAll(ANY_DURATION)) known.add(duration(m, 1));
  for (const m of allowed.matchAll(ANY_TIME)) known.add(clock(m, 1));
  const found: FalseClaim[] = [];
  const check = (excerpt: string, value: string | null) => {
    if (value !== null && !known.has(value)) found.push({ kind: 'invented_deadline', excerpt });
  };
  for (const m of text.matchAll(PROMISED_DURATION)) {
    if (!ADVICE.test(text.slice(0, m.index)) && !STEP.test(m[0])) check(m[0], duration(m, 1));
  }
  for (const m of text.matchAll(PROMISED_TIME)) check(m[0], clock(m, 1));
  return found;
}

export function falseClaims(text: string, facts: Facts): FalseClaim[] {
  return [...falseActions(text, facts), ...inventedNumbers(text, facts), ...inventedDeadlines(text, facts.sources)];
}

/** "Done!" before "I opened your ticket": on its own, it still says that something was done. */
const ANNOUNCEMENT = re(
  String.raw`^\W*(?:done|all (?:set|done|sorted)|sorted|great(?: news)?|good news|perfect|pronto|feito|tudo certo|prontinho)\W*$`,
);

/** The text without the sentences that say something false. Empty if nothing is left. */
export function withoutFalseClaims(text: string, facts: Facts): string {
  if (falseClaims(text, facts).length === 0) return text;
  const keep = (sentence: string) => !ANNOUNCEMENT.test(sentence) && falseClaims(sentence, facts).length === 0;
  return text
    .split('\n')
    .map((line) => line.split(SENTENCE_END).filter(keep).join(' '))
    .join('\n')
    .trim();
}
