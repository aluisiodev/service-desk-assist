import { createTicketNumbers } from '@sda/ticket-desk';
import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@/lib/chat';
import { translator, type Language } from '@/lib/i18n';
import { wantsAnalyst } from '@/server/agent/analyst-request';
import { BasicResponder } from '@/server/agent/basic-responder';
import { falseClaims } from '@/server/agent/llm/claims';
import { buildInstructions } from '@/server/agent/llm/instructions';
import { TurnState } from '@/server/agent/llm/turn';
import { RoutedResponder } from '@/server/agent/routed-responder';
import { englishTerms } from '@/server/agent/search-terms';
import type { AgentContext, AgentReply } from '@/server/agent/types';
import { ConversationService } from '@/server/conversations/service';
import { isApproval, isCancellation } from '@/server/drafts/text-replies';
import { ANA, createConversationRepo, createServiceDesk, databaseOf, draftsFor, NOW } from './helpers';

const { say, sayEach } = translator('pt');

async function basicMode(opts: { down?: boolean; user?: typeof ANA } = {}) {
  const user = opts.user ?? ANA;
  const { access } = await createServiceDesk({ down: opts.down ?? false });
  const repo = await createConversationRepo();
  const drafts = draftsFor(repo);
  const basic = new BasicResponder(access, drafts);
  const conversation = await repo.createIfNoneActive({ ...user, id: user.employeeId }, NOW);
  const context = (text: string): AgentContext => ({
    conversation,
    user,
    history: [{ role: 'employee', text, blocks: [] } as unknown as ChatMessage],
    text,
    messageId: 'm',
    now: NOW,
  });
  return { basic, drafts, conversation, context, access, ask: (text: string) => basic.respond(context(text)) };
}

/** Every sentence of ours in a reply that would still show up in English. */
function untranslated({ messages, handoff }: AgentReply): string[] {
  const paragraphs = [...messages.map((m) => m.text), handoff?.summary ?? ''].flatMap((text) => text.split('\n\n'));
  const options = messages.flatMap((m) =>
    (m.blocks ?? []).flatMap((b) =>
      b.type === 'quick_replies' ? b.options.flatMap((o) => [o.label, o.value ?? o.label]) : [],
    ),
  );
  const why = messages.flatMap(({ trace }) => [
    trace.engine,
    trace.understood ?? '',
    trace.reasoning ?? '',
    ...trace.steps.flatMap((s) => [s.label, s.detail ?? '']),
  ]);
  return [...paragraphs, ...options, ...why].filter((text) => text !== '' && say(text) === text);
}

describe('basic mode in Portuguese', () => {
  it.each([
    ['Qual é o status dos meus chamados?', 'check_tickets'],
    ['meus chamados', 'check_tickets'],
    ['Como está o INC-20311?', 'check_ticket'],
    ['INC-20311: agora o Excel também trava', 'add_ticket_info'],
    ['Como adiciono informações ao INC-20311?', 'add_ticket_info'],
    ['Quero falar com um analista', 'talk_to_analyst'],
    ['Quero falar com o suporte', 'talk_to_analyst'],
    ['Quero falar com alguém sobre férias', 'out_of_scope'],
    ['Quero falar com alguém sobre o sistema de férias', 'talk_to_analyst'],
    ['Minha impressora não imprime', 'report_problem'],
    ['O projetor da sala travou', 'report_problem'],
    ['Quero abrir um chamado', 'open_ticket'],
    ['Minha VPN mostra o erro 809', 'question'],
    ['Qual é o horário do suporte?', 'question'],
    ['Esqueci minha senha da rede', 'question'],
    ['Meu notebook está lento depois da atualização', 'question'],
    ['Como faço para instalar um programa?', 'question'],
    ['Quando cai o vale refeição?', 'out_of_scope'],
    ['Obrigado!', 'wrap_up'],
    ['Isso resolveu, valeu', 'wrap_up'],
    ['Não, valeu', 'wrap_up'],
    ['O problema da impressora foi consertado na semana passada', 'confirm_solved'],
    ['Cliquei em um link suspeito', 'security_incident'],
    ['Como sei se minha conta foi hackeada?', 'security_question'],
  ])('understands "%s"', async (text, intent) => {
    const { ask } = await basicMode();
    expect((await ask(text)).messages[0]!.trace.intent).toBe(intent);
  });

  it.each(['Não funcionou', 'Ainda não resolveu', 'A impressora parou de funcionar'])(
    'does not take "%s" as solved',
    async (text) => {
      const { ask } = await basicMode();
      expect((await ask(text)).messages[0]!.trace.intent).not.toMatch(/wrap_up|confirm_solved/);
    },
  );

  it('has a translation for everything it says', async () => {
    const texts = [
      'What is the status of my tickets?',
      'INC-20311',
      'REQ-10442',
      'INC-20298',
      'INC-20150',
      'INC-20330',
      'INC-20311: now Excel freezes too',
      'INC-20150: it happened again today',
      'INC-20330: it happened again today',
      'How do I add information to INC-20311?',
      'I want to talk to an analyst',
      'I want to talk to an analyst about INC-20311',
      'I want to talk to an analyst about REQ-10442',
      'I want to open a ticket',
      'VPN error 809',
      'how do I know if my account was hacked with vpn error 809',
      'How do I know if my computer was infected?',
      'How much vacation do I have?',
      'I want to talk to someone about my vacation',
      "My printer won't print",
      'thanks',
      'they fixed the printer last week',
      'My laptop was stolen',
      'I clicked a suspicious link',
      'my account was hacked',
      'xyzzy',
    ];
    const { ask, basic, context, drafts, conversation } = await basicMode();
    const missing = (await Promise.all(texts.map(ask))).flatMap(untranslated);
    const down = await basicMode({ down: true });
    missing.push(...untranslated(await down.ask('What is the status of my tickets?')));
    const { view } = await drafts.create(
      conversation.id,
      ANA.employeeId,
      { kind: 'comment', data: { ticketId: 'INC-20311', ticketTitle: 'x', text: 'y' } },
      NOW,
    );
    missing.push(...untranslated(await basic.respond({ ...context('thanks'), pendingDraft: view })));
    // Numbers only, and what the connection said when it failed, stay as they came.
    expect(missing.filter((text) => !/^D-\d+ → | on GET |not respond|failed|unavailable/i.test(text))).toEqual([]);
  });

  it('each button does the same in both languages', async () => {
    const { ask } = await basicMode();
    for (const sent of [
      'Talk to an analyst',
      'What is the status of my tickets?',
      'How do I add information to INC-20311?',
      'No, thanks',
      'That solved it, thanks',
    ]) {
      const [english, portuguese] = [await ask(sent), await ask(say(sent))];
      expect(say(sent)).not.toBe(sent);
      expect(portuguese.messages[0]!.trace.intent, sent).toBe(english.messages[0]!.trace.intent);
    }
    expect(isCancellation(say('Cancel the draft'))).toBe(true);
  });

  it('status and priority read well in the middle of a sentence', () => {
    expect(say('Status: in progress. It is on time.')).toBe('Status: em andamento. Está no prazo.');
    expect(say('Done: I opened INC-20519 with high priority. An analyst will reply by 28 Oct, 08:40.')).toBe(
      'Pronto: abri o INC-20519 com prioridade alta. Um analista vai responder até 28 out, 08:40.',
    );
  });

  it('keeps what the AI wrote and translates the paragraph that the app added', () => {
    const added = 'I am not confident enough to solve this on my own, so I called an analyst to help.';
    expect(sayEach(`Vou verificar isso.\n\n${added}`)).toBe(
      'Vou verificar isso.\n\nNão tenho confiança suficiente para resolver isto sozinho, então chamei um analista para ajudar.',
    );
    for (const text of ['With another VPN client, it works.', 'Closed tickets stay in the list.']) {
      expect(sayEach(text)).toBe(text);
    }
  });
});

describe('search terms', () => {
  it('turns a request in Portuguese into the words of the articles', () => {
    expect(englishTerms('Minha senha está bloqueada')).toBe('password locked');
    expect(englishTerms('My VPN shows error 809')).toBeNull();
  });
});

describe('asking for an analyst in Portuguese', () => {
  it.each([
    'Falar com um analista',
    'quero falar com alguém',
    'Posso conversar com uma pessoa de verdade?',
    'preciso falar com alguém do suporte',
    'quero falar com o suporte',
    'posso falar com a equipe de TI?',
    'me transfere para um atendente',
    'Chama um técnico, por favor',
    'O Excel travou, preciso de um analista',
    'alguém pode me ligar?',
    'pode escalar este chamado?',
    'atendente',
  ])('yes: %s', (text) => expect(wantsAnalyst(text)).toBe(true));

  it.each([
    'Sou analista de negócios e meu Excel travou',
    'Quero falar com alguém do RH',
    'Quero falar com o suporte da Microsoft',
    'Não quero falar com o suporte',
    'Não quero falar com um analista',
    'não precisa chamar um técnico',
    'O analista pediu para reiniciar',
    'Alguém mais está sem internet?',
    'Preciso de um analista de dados na minha equipe',
  ])('no: %s', (text) => expect(wantsAnalyst(text)).toBe(false));

  it('does not wait for the AI', async () => {
    const { basic, access } = await basicMode();
    const routed = new RoutedResponder(basic, basic, access.numbers);
    expect(routed.usesRules('Quero falar com um analista')).toBe(true);
    expect(routed.usesRules('Não consigo falar com o servidor')).toBe(false);
  });
});

describe('answering a draft in Portuguese', () => {
  it.each([
    'sim',
    'Sim, por favor',
    'sim, está certo',
    'ok, pode enviar',
    'Pode abrir',
    'pode',
    'Confirmo!',
    'confirma o rascunho',
    'perfeito, pode mandar',
    'isso mesmo, pode abrir o chamado',
    'claro, obrigado',
  ])('approves: %s', (text) => expect(isApproval(text)).toBe(true));

  it.each([
    'sim?',
    'obrigado',
    'ok, obrigado',
    'ok, perfeito, valeu',
    'beleza',
    'perfeito',
    'não',
    'sim, mas muda o título',
    'pode esperar',
    'pode cancelar',
    'pode abrir amanhã',
    'não pode abrir',
    'abrir um chamado da impressora',
  ])('does not approve: %s', (text) => expect(isApproval(text)).toBe(false));

  it.each(['cancela', 'Cancelar o rascunho', 'pode cancelar', 'esquece isso', 'deixa pra lá', 'descarta, por favor'])(
    'cancels: %s',
    (text) => expect(isCancellation(text)).toBe(true),
  );
  it.each(['cancelar minha reunião', 'esqueci minha senha', 'não cancela', 'deixa o chamado aberto', 'pode abrir'])(
    'does not cancel: %s',
    (text) => expect(isCancellation(text)).toBe(false),
  );
});

describe('information or question about a ticket', () => {
  const numbers = createTicketNumbers(['INC-']);
  it('saves information, not a question', () => {
    expect(numbers.readComment('INC-20311: quando abro o Excel, ele trava')).not.toBeNull();
    expect(numbers.readComment('INC-20311: quando vai ficar pronto')).toBeNull();
    expect(numbers.readComment('INC-20311: alguma novidade sobre isso')).toBeNull();
    expect(numbers.readComment('INC-20311: tem previsão de solução')).toBeNull();
  });
});

describe('what the AI says in Portuguese is checked too', () => {
  const facts = {
    created: false,
    updated: false,
    reopened: false,
    transferred: false,
    inProgress: false,
    draftReplaced: false,
    numbers: new Set(['INC-20311']),
    findTicketNumbers: createTicketNumbers(['INC-']).findAll,
    sources: 'reply by 14:00 (4 business hours)',
  };
  it.each([
    'Pronto, abri o chamado para você.',
    'Acabei de abrir seu chamado.',
    'Enviei sua solicitação para a equipe.',
    'Transferi você para um analista.',
    'Desbloqueei sua conta.',
    'Um analista responde nas próximas 2 horas.',
    'O INC-99999 está em andamento.',
  ])('refuses: %s', (text) => expect(falseClaims(text, facts)).not.toEqual([]));

  it.each([
    'Preparei um rascunho do chamado. Revise e confirme para eu abrir.',
    'Quer que eu abra um chamado?',
    'Assim que você confirmar, o chamado será aberto.',
    'O INC-20311 está em andamento, com resposta até 14:00.',
    'O suporte responde em até 4 horas úteis.',
    'Registrei que só você é afetado; falta confirmar o chamado.',
    'Posso transferir você para um analista.',
  ])('accepts: %s', (text) => expect(falseClaims(text, facts)).toEqual([]));
});

describe('language of the reply of the AI', () => {
  it('follows the employee, and the screens when the message does not say', async () => {
    const { context, access, drafts } = await basicMode();
    const instructions = (language?: Language) =>
      buildInstructions(
        new TurnState({ ...context('VPN'), ...(language ? { language } : {}) }, { serviceDesk: access, drafts }),
      );
    expect(instructions('pt')).toContain('at the start, use Brazilian Portuguese');
    expect(instructions('en')).toContain('at the start, use English');
    expect(instructions()).toContain('at the start, use English');
  });
});

describe('a whole conversation in Portuguese, without AI', () => {
  it('draft approved with "sim" and saved to the ticket', async () => {
    const repo = await createConversationRepo();
    const { client, access } = await createServiceDesk({ appDb: databaseOf(repo) });
    const drafts = draftsFor(repo);
    const service = new ConversationService({
      repo,
      serviceDesk: access,
      drafts,
      responder: new BasicResponder(access, drafts),
      clock: () => NOW,
    });
    await service.sendEmployeeMessage(ANA, 'INC-20311: agora o Excel também trava');
    const { messages } = await service.sendEmployeeMessage(ANA, 'sim, pode enviar');
    expect(sayEach(messages.at(-1)!.text)).toBe(
      'Pronto, adicionei a informação ao INC-20311. O analista vai ver no histórico do chamado.',
    );
    const events = await client.forActor(ANA.employeeId).getTicketEvents('INC-20311');
    expect(events.at(-1)?.body).toBe('agora o Excel também trava');
  });
});
