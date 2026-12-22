import { describe, expect, it } from 'vitest';
import { createFakeGoogle, FakeSheet, type Cell, type FakeReply, type FakeRequest } from './fake-google';
import { loadGs } from './load-gs';

const SOURCES = ['Config', 'Mapping', 'Api', 'Sheet', 'Mail', 'Triggers'].map((f) => `src/${f}.gs`);

interface Script {
  onFormSubmit(e: unknown): void;
  reprocessLastResponse(): void;
  installTriggers(): void;
}

const HEADERS = [
  'Carimbo de data/hora',
  'Endereço de e-mail',
  'O que você precisa?',
  'Categoria',
  'Título',
  'Descreva o problema ou o pedido',
  'Quem é afetado?',
  'Isso impede você de trabalhar?',
  'Existe uma alternativa enquanto isso?',
  'Há um compromisso hoje que depende disso?',
];
const RESPONSE: Cell[] = [
  new Date('2026-12-22T13:05:07.123Z'),
  'pessoa@example.org',
  'Relatar um problema',
  'Hardware',
  'Impressora não imprime',
  'Mostra papel preso, mas não há nada.',
  'Somente eu',
  'Não',
  'Sim',
  'Não',
];
const PROPERTIES = {
  SERVICE_DESK_URL: 'https://app.test/',
  WORKSPACE_INTEGRATION_KEY: 'chave-de-teste-da-integracao-0123456789',
  EMAIL_ALIASES: '{"pessoa@example.org":"ana.souza@example.com"}',
};
const created: FakeReply = {
  http: 201,
  body: { ticketId: 'INC-1', priority: 'media', reason: 'Atrapalha.', slaDue: '2026-12-23T17:20:00.000Z' },
};
const unavailable: FakeReply = { http: 503, body: { error: { code: 'x', message: 'Fora do ar.' } } };

/** Monta a planilha com uma resposta; cada chamada HTTP consome um item de `replies` (o último se repete). */
function setup(replies: (FakeReply | Error)[], properties: Record<string, string> = PROPERTIES) {
  const requests: FakeRequest[] = [];
  // Planilha "justa", sem colunas sobrando, como uma que a pessoa enxugou.
  const sheet = new FakeSheet('Respostas ao formulário 1', [[...HEADERS], [...RESPONSE]], 'https://forms', 10);
  const google = createFakeGoogle({
    sheet,
    properties,
    fetch: (request) => {
      requests.push(request);
      const reply = replies.length > 1 ? replies.shift()! : replies[0]!;
      if (reply instanceof Error) throw reply;
      return reply;
    },
  });
  const script = loadGs<Script>(SOURCES, ['onFormSubmit', 'reprocessLastResponse', 'installTriggers'], google.services);
  const submit = () => script.onFormSubmit({ range: sheet.getRange(2, 1) });
  return {
    ...google,
    script,
    sheet,
    requests,
    replies,
    submit,
    keys: () => requests.map((r) => r.options.headers['Idempotency-Key']),
  };
}

describe('Apps Script: do Forms ao e-mail', () => {
  it('abre o chamado, preenche a planilha, envia a confirmação e registra no Log', () => {
    const t = setup([created]);
    t.submit();

    expect(t.requests[0]?.url).toBe('https://app.test/api/integrations/workspace/tickets');
    expect(t.requests[0]?.options.headers['x-integration-key']).toBe(PROPERTIES.WORKSPACE_INTEGRATION_KEY);
    expect(JSON.parse(t.requests[0]!.options.payload)).toMatchObject({ email: 'ana.souza@example.com' });

    const row = t.sheet.record(2);
    expect(row).toMatchObject({
      Chamado: 'INC-1',
      Prioridade: 'Média',
      Motivo: 'Atrapalha.',
      Prazo: '23/12/2026 às 14:20',
      'Status da integração': 'Aberto',
    });
    expect(row['ID da resposta']).toMatch(/^forms-[0-9a-f]{64}$/);
    expect(t.keys()).toEqual([row['ID da resposta']]);

    // A confirmação vai para quem respondeu, não para o funcionário do apelido.
    expect(t.emails).toHaveLength(1);
    expect(t.emails[0]).toMatchObject({ to: 'pessoa@example.org', subject: 'Chamado INC-1 aberto' });
    expect(t.emails[0]?.body).not.toContain('papel preso');

    expect(t.log()?.record(2)).toMatchObject({ HTTP: 201, Tentativas: 1, Resultado: 'Aberto' });
  });

  it('reenviar a mesma resposta usa a mesma chave e não manda outro e-mail', () => {
    const t = setup([created]);
    t.submit();
    t.script.reprocessLastResponse();
    expect(new Set(t.keys()).size).toBe(1);
    expect(t.requests).toHaveLength(2);
    expect(t.emails).toHaveLength(1);

    // Mesmo que alguém apague a coluna da chave, ela é recalculada igual.
    t.sheet.rows[1]![t.sheet.rows[0]!.indexOf('ID da resposta')] = '';
    t.submit();
    expect(new Set(t.keys()).size).toBe(1);
  });

  it('falha passageira: tenta de novo com a mesma chave até conseguir', () => {
    const t = setup([new Error('DNS'), unavailable, created]);
    t.submit();
    expect(t.requests).toHaveLength(3);
    expect(new Set(t.keys()).size).toBe(1);
    expect(t.sleeps).toEqual([2000, 4000]);
    expect(t.sheet.record(2)['Status da integração']).toBe('Aberto');
    expect(t.log()?.record(2)).toMatchObject({ HTTP: 201, Tentativas: 3 });
  });

  it('app fora do ar: a linha fica "Pendente" e um reenvio depois abre o chamado', () => {
    const t = setup([unavailable]);
    t.submit();
    expect(t.requests).toHaveLength(3);
    expect(t.sheet.record(2)).toMatchObject({ Chamado: '', 'Status da integração': 'Pendente' });
    expect(t.emails).toHaveLength(0);

    t.replies.splice(0, 1, created);
    t.script.reprocessLastResponse();
    expect(t.sheet.record(2)).toMatchObject({ Chamado: 'INC-1', 'Status da integração': 'Aberto' });
    expect(t.emails).toHaveLength(1);
    expect(new Set(t.keys()).size).toBe(1);
  });

  it('um chamado já aberto não volta para "Pendente" se o reenvio falhar', () => {
    const t = setup([created]);
    t.submit();
    t.replies.splice(0, 1, unavailable);
    t.submit();
    expect(t.sheet.record(2)).toMatchObject({ Chamado: 'INC-1', 'Status da integração': 'Aberto' });
    expect(t.log()?.record(3)).toMatchObject({ HTTP: 503, Resultado: 'Pendente' });
  });

  it('duplicata e recusa: uma tentativa só, status na planilha e nenhum e-mail', () => {
    const duplicate = { code: 'possible_duplicate', message: 'Já existe o INC-9.', ticketId: 'INC-9' };
    const a = setup([{ http: 409, body: { error: duplicate } }]);
    a.submit();
    expect(a.sheet.record(2)).toMatchObject({ Chamado: 'INC-9', 'Status da integração': 'Possível duplicata' });

    const b = setup([{ http: 404, body: { error: { code: 'employee_not_found', message: 'Nenhum funcionário.' } } }]);
    b.submit();
    expect(b.sheet.record(2)).toMatchObject({ Motivo: 'Nenhum funcionário.', 'Status da integração': 'Recusado' });

    expect([a.requests.length, b.requests.length, a.emails.length, b.emails.length]).toEqual([1, 1, 0, 0]);
  });

  it('se só o e-mail falhar, o chamado continua "Aberto" e o Log conta o motivo', () => {
    const t = setup([created]);
    t.services.MailApp.sendEmail = () => {
      throw new Error('cota diária');
    };
    t.submit();
    expect(t.sheet.record(2)['Status da integração']).toBe('Aberto');
    expect(t.log()?.record(2).Detalhe).toBe('Chamado aberto, mas o e-mail não foi enviado: cota diária');
  });

  it('sem configuração, não chama a API e explica o que falta', () => {
    const t = setup([created], { ...PROPERTIES, SERVICE_DESK_URL: 'http://sem-https.test' });
    t.submit();
    expect(t.requests).toHaveLength(0);
    expect(t.sheet.record(2)).toMatchObject({
      Motivo: 'Defina SERVICE_DESK_URL (começando com https://).',
      'Status da integração': 'Pendente',
    });
    expect(() => t.script.installTriggers()).toThrow('SERVICE_DESK_URL');
  });

  it('installTriggers pode rodar duas vezes sem criar gatilho repetido', () => {
    const t = setup([created]);
    t.script.installTriggers();
    t.script.installTriggers();
    expect(t.triggers).toEqual([{ handler: 'onFormSubmit' }]);
    expect(t.sheet.rows[0]).toHaveLength(HEADERS.length + 6);
  });
});
