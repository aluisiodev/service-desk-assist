import { normalizeText, textSimilarity } from '@sda/domain';
import { createTicketNumbers } from '@sda/ticket-desk';
import { runInNewContext } from 'node:vm';
import { beforeAll, describe, expect, it } from 'vitest';
import { wantsAnalyst } from '@/server/agent/analyst-request';
import { BasicResponder } from '@/server/agent/basic-responder';
import { withoutFalseClaims } from '@/server/agent/llm/claims';
import { salvageFinalAnswer } from '@/server/agent/llm/llm-responder';
import { isSecurityIncident } from '@/server/agent/security-incident';
import type { AgentContext } from '@/server/agent/types';
import { isApproval, isCancellation } from '@/server/drafts/text-replies';
import { translator } from '@/lib/i18n';
import { englishTerms } from '@/server/agent/search-terms';
import { withoutSecrets } from '@/server/privacy/secrets';
import { ANA, createConversationRepo, createServiceDesk, draftsFor, NOW } from './helpers';

/**
 * Every rule that reads what people (or the model) write, with the longest and most repetitive
 * texts the app accepts. A slow regular expression holds the whole process, for everybody: it
 * once froze the server with a long code and a few words.
 */

/** Runs with a time limit, so that a rule that hangs fails the test instead of hanging it too. */
const within = (ms: number, check: () => unknown): unknown =>
  runInNewContext('check()', { check }, { timeout: ms }) as unknown;

const MAX_LENGTH = 2000; // Limit of a chat message.
const fill = (piece: string, end = '') =>
  piece.repeat(Math.ceil(MAX_LENGTH / piece.length)).slice(0, MAX_LENGTH - end.length) + end;

const code = 'c'.repeat(1900);
const TEXTS = [
  `${code} shows up every time I open the file`,
  `cancel ${code} shows up every time I open the file`,
  `INC-20311: ${code} ${'?'.repeat(80)}`,
  ...['c', '9', ' ', '\n', '-', '?', '. ', 'a ', '0x9f/', 'é', '#', 'INC-', 'INC 2', '"message": ', '{', '\\"'].map(
    (p) => fill(p),
  ),
  // Words the rules look for, repeated, and then something that does not fit.
  ...[
    'cancel ',
    'yes ',
    'ok ',
    'ok ok thanks ',
    'please ',
    'thank you ',
    'great thanks ',
    'it is ',
    'that solved it ',
    'now fixed ',
    'not ',
    'do not want a ',
    'have an analyst ',
    'real human support ',
    'can you please get ',
    'escalate this ',
    'to be escalated ',
    'talk to a ',
    'someone that ',
    'open ',
    'ticket ',
    'ticket 12 ',
    'ticket number: ',
    'any news ',
    'hi hello ',
    'is it ',
    'clicked on the link in ',
    'typed my password a ',
    'lost my work company laptop ',
    'computer has been ',
    'password is ',
    'password: ',
    'password now is now ',
    '4 1-',
    'i checked and ',
    'I have opened the ',
    'within 1 ',
    'by 10:00 ',
    'sim ',
    'pode ',
    'sim pode abrir ',
    'ok obrigado ',
    'por favor ',
    'cancela isso ',
    'isso resolveu ',
    'muito obrigado ',
    'nao quero falar com um ',
    'falar com um atendente de ',
    'quando vai ',
    'como adiciono mais ',
    'abri o chamado ',
    'acabei de ',
    'message: "a", confidence: ',
    'confidence: 0.9 reason: ',
  ].flatMap((piece) => [fill(piece), fill(piece, ' xyz')]),
];

let basic: BasicResponder;
let context: Omit<AgentContext, 'text'>;
beforeAll(async () => {
  const repo = await createConversationRepo();
  const { access } = await createServiceDesk();
  basic = new BasicResponder(access, draftsFor(repo));
  const conversation = await repo.createIfNoneActive({ ...ANA, id: ANA.employeeId }, NOW);
  context = { conversation, user: ANA, history: [], messageId: 'm', now: NOW };
});

const numbers = createTicketNumbers(['INC-', 'REQ-', '#']);
const NOTHING_DONE = {
  created: false,
  updated: false,
  reopened: false,
  transferred: false,
  inProgress: false,
  draftReplaced: false,
  numbers: new Set<string>(),
  findTicketNumbers: numbers.findAll,
  sources: '',
};
const { say, sayEach } = translator('pt');
const RULES: Record<string, (text: string) => unknown> = {
  'reading a message in Portuguese': (t) => [
    sayEach(t),
    say(`Ana Souza asked to talk to an analyst. INC-1 (${t}), resolved, low priority. Last messages: ${t}`),
    englishTerms(t),
  ],
  'approving a draft': isApproval,
  'canceling a draft': isCancellation,
  'asking for an analyst': wantsAnalyst,
  'reporting a security incident': isSecurityIncident,
  'passwords and card numbers': withoutSecrets,
  'false claims of the model': (t) => withoutFalseClaims(t, NOTHING_DONE),
  'ticket numbers': (t) => [numbers.find(t), numbers.readComment(t), numbers.isSelection(t), numbers.normalize(t)],
  'similar problems': (t) => [normalizeText(t), textSimilarity(t, `${t} other words`)],
  'the decision written as text by the model': salvageFinalAnswer,
  // Its rules run before the first wait, which is what the limit measures.
  'basic mode': (text) => void basic.respond({ ...context, text }),
};

describe.each(Object.keys(RULES))('%s', (name) => {
  it('takes milliseconds with any long message', () => {
    for (const text of TEXTS) {
      expect(() => within(100, () => RULES[name]!(text)), JSON.stringify(text.slice(0, 40))).not.toThrow();
    }
  });
});
