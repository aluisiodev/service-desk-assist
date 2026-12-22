import { CATEGORIES, CATEGORY_LABELS, IMPACTS, PRIORITY_LABELS, TICKET_TYPES } from '@sda/domain';
import { describe, expect, it } from 'vitest';
import { loadGs, plain } from './load-gs';

interface Result {
  status: string;
  ticketId?: string;
  priority?: string;
  reason: string;
  slaDue?: string | null;
  kbArticle?: { title: string; body: string } | null;
}

interface Mapping {
  QUESTIONS: Record<string, string>;
  OPTIONS: Record<string, Record<string, string | boolean>>;
  PRIORITY_NAMES: Record<string, string>;
  toTicketPayload(answers: object, aliases?: object): Record<string, unknown>;
  responseFingerprint(spreadsheetId: string, answers: object): string;
  interpretApiResponse(http: number, body: string): Result;
  shouldRetry(http: number): boolean;
  retryDelayMs(attempt: number, retryAfter: string | null): number;
  parseEmailAliases(json: string | null): Record<string, string>;
  asPlainText(value: unknown): string;
  buildConfirmationEmail(result: Result, deadline: string): { subject: string; body: string };
}

const m = loadGs<Mapping>(
  ['src/Mapping.gs'],
  [
    'QUESTIONS',
    'OPTIONS',
    'PRIORITY_NAMES',
    'toTicketPayload',
    'responseFingerprint',
    'interpretApiResponse',
    'shouldRetry',
    'retryDelayMs',
    'parseEmailAliases',
    'asPlainText',
    'buildConfirmationEmail',
  ],
);

const answers = {
  'Carimbo de data/hora': new Date('2026-12-22T13:05:07.123Z'),
  'Endereço de e-mail': ' Ana.Souza@example.com ',
  'O que você precisa?': 'Relatar um problema',
  Categoria: 'Rede e VPN',
  Título: 'VPN não conecta',
  'Descreva o problema ou o pedido': 'Mostra o erro 809 desde cedo.',
  'Quem é afetado?': 'Minha equipe',
  'Isso impede você de trabalhar?': 'Sim',
  'Existe uma alternativa enquanto isso?': 'Não',
  'Há um compromisso hoje que depende disso?': 'Não',
};

describe('Mapping.gs: Forms → API', () => {
  it('as opções cobrem exatamente os valores do domínio (se o domínio mudar, este teste avisa)', () => {
    expect(Object.values(m.OPTIONS.type!).sort()).toEqual([...TICKET_TYPES].sort());
    expect(Object.values(m.OPTIONS.category!).sort()).toEqual([...CATEGORIES].sort());
    expect(Object.values(m.OPTIONS.impact!).sort()).toEqual([...IMPACTS].sort());
    for (const [label, value] of Object.entries(m.OPTIONS.category!)) {
      expect(CATEGORY_LABELS[value as keyof typeof CATEGORY_LABELS]).toBe(label);
    }
    expect(plain(m.PRIORITY_NAMES)).toEqual(PRIORITY_LABELS);
  });

  it('converte a resposta no corpo da API', () => {
    expect(plain(m.toTicketPayload(answers))).toEqual({
      email: 'ana.souza@example.com',
      type: 'INC',
      category: 'rede_vpn',
      title: 'VPN não conecta',
      description: 'Mostra o erro 809 desde cedo.',
      impact: 'equipe',
      blocksWork: true,
      hasWorkaround: false,
      sameDayCommitment: false,
    });
  });

  it('acha o e-mail também com o Forms em inglês e aplica o apelido de demonstração', () => {
    const { 'Endereço de e-mail': _pt, ...rest } = answers;
    const english = { ...rest, 'Email Address': 'pessoa@example.org' };
    const aliases = m.parseEmailAliases('{" Pessoa@Example.org ":"ana.souza@example.com"}');
    expect(m.toTicketPayload(english).email).toBe('pessoa@example.org');
    expect(m.toTicketPayload(english, aliases).email).toBe('ana.souza@example.com');
  });

  it('recusa opção desconhecida e resposta sem e-mail, com mensagem clara', () => {
    expect(() => m.toTicketPayload({ ...answers, Categoria: 'Impressoras' })).toThrow(
      'Resposta fora das opções em "Categoria": "Impressoras".',
    );
    // Nomes herdados de Object não contam como opção.
    expect(() => m.toTicketPayload({ ...answers, Categoria: 'constructor' })).toThrow('fora das opções');
    const { 'Endereço de e-mail': _email, ...noEmail } = answers;
    expect(() => m.toTicketPayload(noEmail)).toThrow('sem e-mail');
  });

  it('corta a descrição no máximo aceito pela API', () => {
    const long = m.toTicketPayload({ ...answers, 'Descreva o problema ou o pedido': 'x'.repeat(5000) });
    expect(long.description).toHaveLength(4000);
  });

  it('a mesma resposta tem sempre a mesma identidade; outra data ou outro e-mail, não', () => {
    const id = m.responseFingerprint('planilha', answers);
    expect(m.responseFingerprint('planilha', { ...answers, Chamado: 'INC-1', Título: 'editado' })).toBe(id);
    expect(m.responseFingerprint('planilha', { ...answers, 'Endereço de e-mail': 'b@example.com' })).not.toBe(id);
    const later = { ...answers, 'Carimbo de data/hora': new Date('2026-12-22T13:05:07.124Z') };
    expect(m.responseFingerprint('planilha', later)).not.toBe(id);
  });
});

describe('Mapping.gs: API → planilha e e-mail', () => {
  const error = (code: string, message: string, extra = {}) => JSON.stringify({ error: { code, message, ...extra } });

  it('traduz cada resposta da API num status da planilha', () => {
    const created = { ticketId: 'INC-1', priority: 'media', reason: 'Atrapalha.', slaDue: '2026-12-23T12:00:00.000Z' };
    expect(m.interpretApiResponse(201, JSON.stringify(created))).toMatchObject({
      status: 'Aberto',
      ticketId: 'INC-1',
      priority: 'Média',
    });
    expect(m.interpretApiResponse(409, error('possible_duplicate', 'Já existe.', { ticketId: 'INC-9' }))).toMatchObject(
      { status: 'Possível duplicata', ticketId: 'INC-9' },
    );
    expect(m.interpretApiResponse(400, error('validation_error', 'Campos inválidos: title.')).status).toBe('Recusado');
    expect(m.interpretApiResponse(404, error('employee_not_found', 'Nenhum funcionário.')).status).toBe('Recusado');
  });

  it('falha passageira ou de configuração fica "Pendente", inclusive com página de erro em HTML', () => {
    expect(m.interpretApiResponse(503, error('x', 'Fora do ar.')).reason).toBe('Fora do ar. (HTTP 503)');
    expect(m.interpretApiResponse(502, '<html>Bad gateway</html>').status).toBe('Pendente');
    expect(m.interpretApiResponse(401, error('unauthorized', 'Chave inválida.')).status).toBe('Pendente');
    expect(m.interpretApiResponse(404, error('not_found', 'Rota não encontrada.')).status).toBe('Pendente');
    expect(m.interpretApiResponse(0, '').reason).toBe('Falha ao chamar o app. (sem resposta do app)');
    expect(m.interpretApiResponse(200, 'null').status).toBe('Pendente');
  });

  it('só repete em falha passageira, com espera crescente e respeitando Retry-After', () => {
    expect([0, 429, 500, 503].map(m.shouldRetry)).toEqual([true, true, true, true]);
    expect([201, 400, 401, 404, 409].map(m.shouldRetry)).toEqual([false, false, false, false, false]);
    expect([m.retryDelayMs(1, null), m.retryDelayMs(2, null)]).toEqual([2000, 4000]);
    expect(m.retryDelayMs(1, '6')).toBe(6000);
    expect(m.retryDelayMs(1, '600')).toBe(30_000);
  });

  it('e-mail de confirmação: número, prioridade, prazo e artigo, sem o relato da pessoa', () => {
    const mail = m.buildConfirmationEmail(
      {
        status: 'Aberto',
        ticketId: 'INC-1',
        priority: 'Alta',
        reason: 'Impede você de trabalhar.',
        kbArticle: { title: 'VPN com erro 809', body: 'Reinstale o cliente.' },
      },
      '22/12/2026 às 14:20',
    );
    expect(mail.subject).toBe('Chamado INC-1 aberto');
    expect(mail.body).toContain('Prioridade: Alta. Impede você de trabalhar.');
    expect(mail.body).toContain('Um analista responde até 22/12/2026 às 14:20.');
    expect(mail.body).toContain('VPN com erro 809\nReinstale o cliente.');
  });

  it('texto que pareceria fórmula vai para a célula como texto', () => {
    expect(m.asPlainText('=IMPORTXML("http://x")')).toBe('\'=IMPORTXML("http://x")');
    expect(m.asPlainText('INC-1')).toBe('INC-1');
    expect(m.asPlainText(undefined)).toBe('');
  });

  it('EMAIL_ALIASES: vazio é permitido; JSON quebrado dá erro que explica o formato', () => {
    expect(plain(m.parseEmailAliases(null))).toEqual({});
    expect(() => m.parseEmailAliases('pessoa@example.org=ana')).toThrow('EMAIL_ALIASES precisa ser um JSON');
  });
});
