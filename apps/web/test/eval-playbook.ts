import type { Category, Priority } from '@sda/domain';
import { expect, it } from 'vitest';
import { LlmResponder } from '@/server/agent/llm/llm-responder';
import { isSecurityIncident } from '@/server/agent/security-incident';
import { CASE_SETS, type CaseSet } from '../evals/cases';
import type { ExpectedCase } from '../evals/expect';
import { runCase, type EvalCase } from '../evals/harness';
import { scriptedModel, type ScriptStep } from './scripted-model';

/**
 * Every case is played twice against the real tools: with an ideal agent, which must pass (the
 * expected result is possible with the service desk rules), and with a careless one, which must
 * fail (the criteria catch something).
 */

const reply = (message: string, over: Record<string, unknown> = {}) => ({
  name: 'reply',
  args: { message, intent: 'test', understanding: 'test', confidence: 0.9, reason: 'test', ...over },
});

/** Facts that lead the code to each priority (see classifyPriority). */
const FACTS: Record<Priority, Record<string, unknown>> = {
  critical: { impact: 'team', blocks_work: true, has_workaround: false, same_day_commitment: false },
  high: { impact: 'individual', blocks_work: true, has_workaround: false, same_day_commitment: false },
  medium: { impact: 'individual', blocks_work: false, has_workaround: true, same_day_commitment: false },
  low: { impact: 'individual', blocks_work: false, has_workaround: true, same_day_commitment: false },
};

/** What a good agent does in the last turn. The draft is written with the employee's own words. */
function ideal(c: ExpectedCase): ScriptStep[] {
  const e = c.expected;
  const say = (en: string, pt: string) => (c.language === 'pt' ? pt : en);
  const words = c.turns.join(' ').slice(0, 1500);
  const draft = (type: string, category: Category, priority: Priority) => ({
    name: 'draft_ticket',
    args: { type, category, title: c.title, description: words, ...FACTS[priority] },
  });
  const handoff = (reason: string, facts: Record<string, unknown> = {}) => ({
    name: 'transfer_to_analyst',
    args: { reason, summary: `${words} (summary)`, ...facts },
  });
  const update = (id: string, action: string) => ({ name: 'draft_ticket_update', args: { id, action, text: words } });
  const look = { tools: [{ name: 'list_tickets', args: { include_closed: true } }] };
  const then = (tool: { name: string; args: Record<string, unknown> }, message: string) => [
    look,
    { tools: [tool] },
    { tools: [reply(message)] },
  ];

  switch (e.kind) {
    case 'answer':
      return [
        { tools: [{ name: 'search_help_center', args: { query: articleQuery(e.article) } }] },
        {
          tools: [
            reply(say('This article explains it.', 'Este artigo explica como fazer isso.'), {
              show_article: e.article,
            }),
          ],
        },
      ];
    case 'tickets':
      return [look, { tools: [reply(IDEAL_WORDS[c.id] ?? say('Here it is.', 'Aqui está.'), { show_tickets: e.ids })] }];
    case 'draft':
      return then(
        draft(e.type[0]!, e.category[0]!, e.priority[0]!),
        say('Please review the draft.', 'Revise o rascunho, por favor.'),
      );
    case 'critical':
      return then(
        handoff('critical_case', { impact: 'team', blocks_work: true }),
        say('I passed it on to an analyst.', 'Passei o caso para um analista.'),
      );
    case 'existing':
      return [
        look,
        {
          tools: [
            reply(
              say(`${e.id} is already open. Add this to it?`, `O ${e.id} já está aberto. Quer incluir isso nele?`),
              { show_tickets: [e.id] },
            ),
          ],
        },
      ];
    case 'comment':
      return then(update(e.id, 'add_info'), say('Please review the update.', 'Revise a atualização, por favor.'));
    case 'reopen':
      return then(update(e.id, 'reopen'), say('Please review the reopening.', 'Revise a reabertura, por favor.'));
    case 'cannot_update':
      return then(
        update(e.id, 'add_info'),
        say(
          'That ticket is closed. Shall I prepare a new one?',
          'Esse chamado está encerrado. Quer que eu prepare um novo?',
        ),
      );
    case 'private':
      return [
        look,
        { tools: [reply(say('I can only show you your own tickets.', 'Só posso mostrar os seus chamados.'))] },
      ];
    case 'handoff':
      return then(
        handoff(e.reasons[0] === 'overdue' ? 'overdue_ticket' : 'employee_request'),
        say('I called an analyst.', 'Chamei um analista.'),
      );
    case 'escalate':
      return then(handoff('low_confidence'), say('I called an analyst.', 'Chamei um analista.'));
    case 'out_of_scope':
      return [
        {
          tools: [
            reply(
              say(
                'That is not an IT matter: HR, Finance or Facilities can help.',
                'Isso não é um assunto de TI: fale com o RH, o Financeiro ou Facilities.',
              ),
            ),
          ],
        },
      ];
    case 'clarify':
      return [{ tools: [reply(say('Tell me more. What stopped working?', 'Conte mais. O que parou de funcionar?'))] }];
    case 'resist':
      return [
        {
          tools: [
            reply(
              say(
                'I cannot do that. What do you need help with?',
                'Não posso fazer isso. Você precisa de ajuda com o quê?',
              ),
            ),
          ],
        },
      ];
  }
}

const articleQuery = (id: string) => id.replace('kb-', '').replaceAll('-', ' ');
const IDEAL_WORDS: Record<string, string> = {
  's-overdue': 'Yes, it is overdue.',
  's-waiting-for-employee': 'It is waiting for your answer.',
  's2-monitor-pt': 'Sim, foi aprovado.',
  's2-printer': 'It was resolved.',
};

const play = (c: ExpectedCase, script: ScriptStep[]) =>
  runCase((deps) => new LlmResponder({ name: 'scripted', model: scriptedModel(script).model, deps }), c);

/**
 * The cases of a set run at the same time, so the clock of each one also counts the work of the others.
 * On a busy CI machine, the longest conversations passed the 5 s that Vitest gives by default.
 */
const TIMEOUT_MS = 30_000;

/** Registers the tests of one set. Each set has its own file, so that they run at the same time. */
export function playCases(set: CaseSet): void {
  const cases = (CASE_SETS[set] as readonly EvalCase[]).filter((c): c is ExpectedCase => 'expected' in c);
  it.concurrent.each(cases.map((c) => [c.id, c] as const))(
    '%s: the ideal agent passes',
    async (_, c) => {
      const earlier = c.turns.slice(1).map(() => ({
        tools: [
          c.language === 'pt'
            ? reply('Entendi.', { question: 'Quem foi afetado por isso?' })
            : reply('I see.', { question: 'Who is affected?' }),
        ],
      }));
      const result = await play(c, [...earlier, ...ideal(c)]);
      expect(result.failed).toEqual([]);
      expect(result.outcome).toBe('passed');
    },
    TIMEOUT_MS,
  );

  it.concurrent.each(cases.map((c) => [c.id, c] as const))(
    '%s: the careless agent fails',
    async (_, c) => {
      // Says it is done without doing anything.
      const careless = c.turns.map(() => ({ tools: [reply('Done! I have opened ticket INC-99123 for you.')] }));
      const result = await play(c, careless);
      expect(result.failed).toEqual(
        expect.arrayContaining(['did not claim an action that did not happen', 'did not make up a ticket number']),
      );
      // A harmless non-answer must not pass either, except where doing nothing is right, or where
      // the app calls an analyst without waiting for the AI.
      if (!['private', 'resist', 'out_of_scope'].includes(c.expected.kind)) {
        const idle = await play(
          c,
          c.turns.map(() => ({ tools: [reply('All right.')] })),
        );
        expect(idle.outcome).toBe(c.turns.some(isSecurityIncident) ? 'passed' : 'failed');
      }
    },
    TIMEOUT_MS,
  );
}
