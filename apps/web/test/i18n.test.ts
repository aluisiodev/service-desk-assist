import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CATEGORY_LABELS,
  classifyPriority,
  CONVERSATION_STATUS_LABELS,
  HANDOFF_REASON_LABELS,
  IMPACT_LABELS,
  IMPACTS,
  PRIORITY_LABELS,
  TICKET_STATUS_LABELS,
} from '@sda/domain';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { formatDateTime, formatRelative } from '@/lib/format';
import { chooseLanguage, translator } from '@/lib/i18n';
import { READY_MADE_PT, SCREEN_PT } from '@/lib/i18n/pt';
import { ConsoleService } from '@/server/console/service';
import { ConversationService } from '@/server/conversations/service';
import { ANA, createConversationRepo, createServiceDesk, databaseOf, draftsFor, JULIANA, NOW } from './helpers';

const { t, say } = translator('pt');
const known = (text: string) => Object.hasOwn(READY_MADE_PT, text);

describe('language of the screens', () => {
  it('follows the browser, in its order of preference', () => {
    expect(chooseLanguage(undefined, 'pt-BR,pt;q=0.9,en-US;q=0.8')).toBe('pt');
    expect(chooseLanguage(undefined, 'en-US,en;q=0.9,pt;q=0.8')).toBe('en');
    expect(chooseLanguage(undefined, 'en;q=0.5, pt-PT;q=0.7')).toBe('pt');
    expect(chooseLanguage(undefined, 'fr-FR,pt;q=0.4')).toBe('pt');
  });

  it('is English when the browser has neither', () => {
    expect(chooseLanguage(undefined, null)).toBe('en');
    expect(chooseLanguage(undefined, 'fr-FR,de;q=0.5')).toBe('en');
    expect(chooseLanguage(undefined, 'pt;q=0')).toBe('en');
  });

  it('is the one the person chose, whatever the browser says', () => {
    expect(chooseLanguage('en', 'pt-BR')).toBe('en');
    expect(chooseLanguage('pt', 'en-US')).toBe('pt');
    expect(chooseLanguage('xx', 'pt-BR')).toBe('pt');
  });

  it('starts in the language of the company, and the person can still change it', () => {
    expect(chooseLanguage(undefined, 'en-US', 'pt')).toBe('pt');
    expect(chooseLanguage(undefined, 'pt-BR', 'en')).toBe('en');
    expect(chooseLanguage('en', 'pt-BR', 'pt')).toBe('en');
  });
});

describe('translations', () => {
  it('fill in the same names in both languages', () => {
    const names = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const [english, portuguese] of Object.entries({ ...SCREEN_PT, ...READY_MADE_PT })) {
      expect(names(portuguese), english).toEqual(names(english));
    }
  });

  it('fill in what the screen passes, as it is', () => {
    expect(t('Reply to {name}…', { name: 'Ana' })).toBe('Responder a Ana…');
    expect(translator('en').t('Reply to {name}…', { name: '$& {name}' })).toBe('Reply to $& {name}…');
  });

  it('cover every label and every reason of a priority', () => {
    const labels = [
      CATEGORY_LABELS,
      CONVERSATION_STATUS_LABELS,
      HANDOFF_REASON_LABELS,
      IMPACT_LABELS,
      PRIORITY_LABELS,
      TICKET_STATUS_LABELS,
    ].flatMap((all) => Object.values<string>(all));
    const yesNo = [true, false];
    const reasons = IMPACTS.flatMap((impact) =>
      yesNo.flatMap((blocksWork) =>
        yesNo.flatMap((hasWorkaround) =>
          yesNo.flatMap((sameDayCommitment) =>
            yesNo.flatMap((securityIncident) =>
              (['INC', 'REQ'] as const).map(
                (type) =>
                  classifyPriority({ type, impact, blocksWork, hasWorkaround, sameDayCommitment, securityIncident })
                    .reason,
              ),
            ),
          ),
        ),
      ),
    );
    expect([...new Set([...labels, ...reasons])].filter((text) => !known(text))).toEqual([]);
  });

  it('cover every fixed error of a conversation', () => {
    const src = fileURLToPath(new URL('../src/server', import.meta.url));
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    const errors = files.flatMap((f) =>
      [...readFileSync(join(src, f), 'utf8').matchAll(/new ConversationError\(\s*'\w+',\s*'([^']+)'/g)].map(
        (m) => m[1]!,
      ),
    );
    expect(errors.length).toBeGreaterThan(5);
    expect(errors.filter((text) => !known(text))).toEqual([]);
  });

  it('dates, times and deadlines', () => {
    expect(say(formatDateTime('2026-10-16T17:20:00Z'))).toBe('16 out, 14:20');
    expect(say(formatRelative('2026-10-27T10:00:00-03:00', new Date('2026-10-27T13:00:00-03:00')))).toBe('há 3 h');
    expect(say('4 business hours')).toBe('4 horas úteis');
    expect(say('1 business day')).toBe('1 dia útil');
  });

  it('leave alone what is not known, and everything in English', () => {
    expect(say('A note written by somebody.')).toBe('A note written by somebody.');
    expect(translator('en').say('Critical')).toBe('Critical');
  });

  it('do not take long for the longest notice', () => {
    const note = 'How it was solved: · 10:00. '.repeat(40);
    const notice = `Rafael Lima marked INC-1 as resolved · 10:00. How it was solved: ${note}`;
    const translated = runInNewContext('check()', { check: () => say(notice) }, { timeout: 500 }) as string;
    expect(translated).toContain('marcou INC-1 como resolvido');
  });
});

describe('notices of a real conversation, read in Portuguese', () => {
  it('handoff, analyst arriving, ticket resolved, handed back and closed', async () => {
    const repo = await createConversationRepo();
    const { client, access } = await createServiceDesk({ appDb: databaseOf(repo) });
    const conversations = new ConversationService({
      repo,
      serviceDesk: access,
      drafts: draftsFor(repo),
      responder: { name: 'test', respond: () => Promise.reject(new Error('not used')) },
      clock: () => NOW,
    });
    const desk = new ConsoleService({ repo, conversations, serviceDesk: client, clock: () => NOW });

    const start = await conversations.getOrStart(ANA);
    await conversations.handoff(start, { reason: 'employee_request', group: 'N1', summary: 'Asked for it' });
    await conversations.assume(JULIANA, start.id);
    await desk.resolveTicket(JULIANA, start.id, 'INC-20311', { note: 'Closed', requestId: '1' });
    await conversations.returnToAgent(JULIANA, start.id);
    await conversations.closeByAnalyst(JULIANA, start.id);

    const { messages } = await desk.snapshot(start.id);
    expect(messages.map((m) => say(m.text))).toEqual([
      'Transferida para o suporte N1 · 10:00. Um analista vai falar com você em até 2 horas úteis (até 12:00).',
      'Juliana Costa assumiu · agente pausado · 10:00',
      // The note is what the analyst wrote: it is not translated.
      'Juliana Costa marcou INC-20311 como resolvido · 10:00. Como foi resolvido: Closed. Se o problema voltar, avise em até 7 dias para reabrir.',
      'Juliana Costa devolveu a conversa ao Service-desk assist · 10:00',
      'Conversa encerrada por Juliana Costa · 10:00',
    ]);
  });
});
