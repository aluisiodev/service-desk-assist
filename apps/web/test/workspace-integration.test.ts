import type { Priority, PriorityRuleId } from '@sda/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkspaceApi, type WorkspaceDeps, type WorkspaceReport } from '@/server/integrations/workspace';
import { RateLimiter } from '@/server/limits/rate-limiter';
import { ANA, createServiceDesk, NOW, RAFAEL } from './helpers';

/**
 * Rotas chamadas pelo Google Apps Script, contra o service desk real (sem rede).
 * Os nomes dos campos aqui são o contrato que o Mapping.gs precisa seguir.
 */

const KEY = 'chave-de-teste-da-integracao-0123456789';

const printer = {
  email: ANA.email,
  type: 'INC',
  category: 'hardware',
  title: 'Impressora do terceiro andar não imprime',
  description: 'A impressora perto da copa mostra papel preso, mas não há nada na bandeja.',
  impact: 'individual',
  blocksWork: false,
  hasWorkaround: true,
  sameDayCommitment: false,
};

async function setup(over: Partial<WorkspaceDeps> & { down?: boolean } = {}) {
  const { client } = await createServiceDesk({ down: over.down ?? false });
  const api = createWorkspaceApi({
    integrationKey: KEY,
    serviceDesk: client,
    rateLimit: new RateLimiter(0),
    clock: () => NOW,
    ...over,
  });
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    api.createTicket(
      new Request('http://app.test/api/integrations/workspace/tickets', {
        method: 'POST',
        headers: { 'x-integration-key': KEY, 'idempotency-key': 'forms-resposta-1', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    );
  const report = (headers: Record<string, string> = { 'x-integration-key': KEY }) =>
    api.report(new Request('http://app.test/api/integrations/workspace/report', { headers }));
  const ticketsOfAna = () => client.forActor(ANA.employeeId).listTickets({ status: 'all' });
  return { client, api, post, report, ticketsOfAna };
}

const errorOf = async (res: Response) =>
  ((await res.json()) as { error: { code: string; message: string; ticketId?: string } }).error;

afterEach(() => vi.restoreAllMocks());

describe('integração com o Google Workspace: acesso', () => {
  it('sem a variável de ambiente, as rotas respondem 404 (integração desligada)', async () => {
    const { post, report } = await setup({ integrationKey: undefined });
    expect((await post(printer)).status).toBe(404);
    expect((await report()).status).toBe(404);
  });

  it('chave ausente ou errada → 401, sem criar nada', async () => {
    const { api, post, report, ticketsOfAna } = await setup();
    const before = (await ticketsOfAna()).length;
    const noKey = new Request('http://app.test/x', { method: 'POST', body: JSON.stringify(printer) });

    expect((await api.createTicket(noKey)).status).toBe(401);
    expect((await post(printer, { 'x-integration-key': 'errada' })).status).toBe(401);
    expect((await post(printer, { 'x-integration-key': `${KEY}x` })).status).toBe(401);
    expect((await report({})).status).toBe(401);
    expect(await ticketsOfAna()).toHaveLength(before);
  });

  it('acima do limite por minuto → 429 com Retry-After', async () => {
    const { report } = await setup({ rateLimit: new RateLimiter(1, 60_000, () => 0) });
    expect((await report()).status).toBe(200);
    const res = await report();
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
  });
});

describe('integração com o Google Workspace: abertura de chamado', () => {
  it('corpo inválido → 400 dizendo quais campos', async () => {
    const { post } = await setup();
    const res = await post({ ...printer, category: 'Impressoras', title: 'Oi', blocksWork: 'Sim' });
    expect(res.status).toBe(400);
    const error = await errorOf(res);
    expect(error.code).toBe('validation_error');
    expect(error.message).toBe('Campos inválidos: category, title, blocksWork.');

    expect((await post('isto não é JSON')).status).toBe(400);
  });

  it('sem Idempotency-Key (ou longa demais) → 400', async () => {
    const { post } = await setup();
    expect((await errorOf(await post(printer, { 'idempotency-key': '' }))).code).toBe('invalid_idempotency_key');
    expect((await post(printer, { 'idempotency-key': 'x'.repeat(151) })).status).toBe(400);
  });

  it('e-mail desconhecido → 404 com mensagem clara; conta técnica também não abre chamado', async () => {
    const { post } = await setup();
    const res = await post({ ...printer, email: 'ninguem@example.com' });
    expect(res.status).toBe(404);
    expect(await errorOf(res)).toEqual({
      code: 'employee_not_found',
      message: 'Nenhum funcionário cadastrado com o e-mail ninguem@example.com.',
    });
    expect((await post({ ...printer, email: 'integracao.workspace@example.com' })).status).toBe(404);
  });

  const rules: readonly [PriorityRuleId, Priority, Partial<typeof printer>][] = [
    ['critica_parado_coletivo', 'critica', { impact: 'equipe', blocksWork: true, hasWorkaround: false }],
    ['alta_compromisso_hoje', 'alta', { sameDayCommitment: true }],
    ['alta_impede_trabalho', 'alta', { blocksWork: true, hasWorkaround: false }],
    ['media_atrapalha', 'media', {}],
    ['baixa_pedido_sem_urgencia', 'baixa', { type: 'REQ', hasWorkaround: false }],
  ];
  it.each(rules)('regra %s → 201 com prioridade %s', async (_rule, priority, facts) => {
    const { client, post } = await setup();
    const res = await post({ ...printer, ...facts });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { ticketId: string; priority: string; reason: string; slaDue: string };
    expect(body.priority).toBe(priority);

    const ticket = await client.forActor(ANA.employeeId).getTicket(body.ticketId);
    expect(ticket).toMatchObject({
      priority,
      priorityReason: body.reason,
      requesterId: ANA.employeeId,
      source: 'portal',
      // Mesma regra do chat: só o crítico vai direto para o N2.
      assignedGroup: priority === 'critica' ? 'N2' : 'N1',
    });
    expect(body.slaDue).toBe(ticket.sla.dueAt);
  });

  it('aceita o e-mail com maiúsculas e espaços', async () => {
    const { post } = await setup();
    expect((await post({ ...printer, email: '  Ana.Souza@Example.com ' })).status).toBe(201);
  });

  it('mesma Idempotency-Key duas vezes → um chamado só e a mesma resposta', async () => {
    const { client, post, ticketsOfAna } = await setup();
    const critical = { ...printer, impact: 'empresa', blocksWork: true, hasWorkaround: false };
    const before = (await ticketsOfAna()).length;

    const first = (await (await post(critical)).json()) as { ticketId: string };
    const again = await post(critical);
    expect(again.status).toBe(201);
    expect(await again.json()).toEqual(first);

    expect(await ticketsOfAna()).toHaveLength(before + 1);
    const events = await client.forActor(ANA.employeeId).getTicketEvents(first.ticketId);
    expect(events.map((e) => e.kind)).toEqual(['created', 'transferred']);
  });

  it('outra resposta com o mesmo problema → 409 com o número do chamado parecido', async () => {
    const { post, ticketsOfAna } = await setup();
    const first = (await (await post(printer)).json()) as { ticketId: string };
    const before = (await ticketsOfAna()).length;

    const res = await post(printer, { 'idempotency-key': 'forms-resposta-2' });
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toMatchObject({ code: 'possible_duplicate', ticketId: first.ticketId });
    expect(await ticketsOfAna()).toHaveLength(before);
  });

  it('sugere um artigo da central de ajuda quando há um relacionado', async () => {
    const { post } = await setup();
    const vpn = { ...printer, category: 'rede_vpn', title: 'VPN com erro 809', description: 'VPN mostra o erro 809.' };
    const withArticle = await (await post({ ...vpn, email: 'elisa.prado@example.com' })).json();
    expect(withArticle).toMatchObject({ kbArticle: { id: 'kb-vpn-809', title: 'VPN com erro 809' } });

    const without = await (await post({ ...printer, title: 'Cadeira range', description: 'Barulho estranho.' })).json();
    expect(without).not.toHaveProperty('kbArticle');
  });

  it('se só a busca de artigos falhar, o chamado é aberto do mesmo jeito', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { client } = await setup();
    const { post } = await setup({
      serviceDesk: { ...client, searchArticles: () => Promise.reject(new Error('fora do ar')) },
    });
    const res = await post(printer);
    expect(res.status).toBe(201);
    expect(await res.json()).not.toHaveProperty('kbArticle');
  });

  it('service desk fora do ar → 503, para o script tentar de novo depois', async () => {
    const { post } = await setup({ down: true });
    const res = await post(printer);
    expect(res.status).toBe(503);
    expect((await errorOf(res)).code).toBe('service_desk_unavailable');
  });
});

describe('integração com o Google Workspace: relatório', () => {
  it('traz abertos, vencidos e críticos de todos os funcionários, sem dados pessoais', async () => {
    const { client, post, report } = await setup();
    await post({ ...printer, impact: 'equipe', blocksWork: true, hasWorkaround: false });

    const res = await report();
    expect(res.status).toBe(200);
    const body = (await res.json()) as WorkspaceReport;

    // Confere com a visão de um analista de verdade.
    const all = await client.forActor(RAFAEL.employeeId).listTickets({ status: 'open' });
    expect(body.generatedAt).toBe(NOW.toISOString());
    expect(body.partial).toBe(false);
    expect(body.open.map((t) => t.ticketId).sort()).toEqual(all.map((t) => t.id).sort());
    expect(body.overdue.map((t) => t.ticketId).sort()).toEqual(
      all
        .filter((t) => t.sla.overdue)
        .map((t) => t.id)
        .sort(),
    );
    expect(body.overdue.map((t) => t.ticketId)).toContain('INC-20311');
    expect(body.critical).toHaveLength(1);
    expect(body.totals).toMatchObject({ open: all.length, overdue: body.overdue.length, critical: 1 });
    expect(Object.values(body.totals.byPriority).reduce((a, b) => a + b, 0)).toBe(all.length);

    const text = JSON.stringify(body);
    expect(text).not.toContain('emp-');
    expect(text).not.toContain('papel preso');
  });
});
