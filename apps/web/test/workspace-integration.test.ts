import type { Priority, PriorityRuleId } from '@sda/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkspaceApi, type WorkspaceDeps, type WorkspaceReport } from '@/server/integrations/workspace';
import { RateLimiter } from '@/server/limits/rate-limiter';
import { ANA, createServiceDesk, NOW, RAFAEL } from './helpers';

/**
 * Routes called by Google Apps Script, against the real service desk (no network).
 * The field names here are the contract Mapping.gs has to follow.
 */

const KEY = 'integration-test-key-0123456789-0123456789';

const printer = {
  email: ANA.email,
  type: 'INC',
  category: 'hardware',
  title: 'Third floor printer does not print',
  description: 'The printer near the kitchen reports a paper jam, but the tray is empty.',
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
        headers: { 'x-integration-key': KEY, 'idempotency-key': 'forms-response-1', ...headers },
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

describe('Google Workspace integration: access', () => {
  it('without the environment variable, the routes answer 404 (integration off)', async () => {
    const { post, report } = await setup({ integrationKey: undefined });
    expect((await post(printer)).status).toBe(404);
    expect((await report()).status).toBe(404);
  });

  it('missing or wrong key → 401, creating nothing', async () => {
    const { api, post, report, ticketsOfAna } = await setup();
    const before = (await ticketsOfAna()).length;
    const noKey = new Request('http://app.test/x', { method: 'POST', body: JSON.stringify(printer) });

    expect((await api.createTicket(noKey)).status).toBe(401);
    expect((await post(printer, { 'x-integration-key': 'wrong' })).status).toBe(401);
    expect((await post(printer, { 'x-integration-key': `${KEY}x` })).status).toBe(401);
    expect((await report({})).status).toBe(401);
    expect(await ticketsOfAna()).toHaveLength(before);
  });

  it('above the per-minute limit → 429 with Retry-After', async () => {
    const { report } = await setup({ rateLimit: new RateLimiter(1, 60_000, () => 0) });
    expect((await report()).status).toBe(200);
    const res = await report();
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
  });
});

describe('Google Workspace integration: opening a ticket', () => {
  it('invalid body → 400 saying which fields', async () => {
    const { post } = await setup();
    const res = await post({ ...printer, category: 'Printers', title: 'Hi', blocksWork: 'Yes' });
    expect(res.status).toBe(400);
    const error = await errorOf(res);
    expect(error.code).toBe('validation_error');
    expect(error.message).toBe('Invalid fields: category, title, blocksWork.');

    expect((await post('this is not JSON')).status).toBe(400);
  });

  it('without an Idempotency-Key (or too long) → 400', async () => {
    const { post } = await setup();
    expect((await errorOf(await post(printer, { 'idempotency-key': '' }))).code).toBe('invalid_idempotency_key');
    expect((await post(printer, { 'idempotency-key': 'x'.repeat(151) })).status).toBe(400);
  });

  it('unknown email → 404 with a clear message; the service account cannot open a ticket either', async () => {
    const { post } = await setup();
    const res = await post({ ...printer, email: 'nobody@example.com' });
    expect(res.status).toBe(404);
    expect(await errorOf(res)).toEqual({
      code: 'employee_not_found',
      message: 'No employee registered with the email nobody@example.com.',
    });
    expect((await post({ ...printer, email: 'workspace.integration@example.com' })).status).toBe(404);
  });

  const rules: readonly [PriorityRuleId, Priority, Partial<typeof printer>][] = [
    ['critical_group_blocked', 'critical', { impact: 'team', blocksWork: true, hasWorkaround: false }],
    ['high_same_day_commitment', 'high', { sameDayCommitment: true }],
    ['high_blocks_work', 'high', { blocksWork: true, hasWorkaround: false }],
    ['medium_disruptive', 'medium', {}],
    ['low_not_urgent', 'low', { type: 'REQ', hasWorkaround: false }],
  ];
  it.each(rules)('rule %s → 201 with %s priority', async (_rule, priority, facts) => {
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
      // Same rule as the chat: only critical goes straight to N2.
      assignedGroup: priority === 'critical' ? 'N2' : 'N1',
    });
    expect(body.slaDue).toBe(ticket.sla.dueAt);
  });

  it('accepts the email with capital letters and spaces', async () => {
    const { post } = await setup();
    expect((await post({ ...printer, email: '  Ana.Souza@Example.com ' })).status).toBe(201);
  });

  it('same Idempotency-Key twice → a single ticket and the same response', async () => {
    const { client, post, ticketsOfAna } = await setup();
    const critical = { ...printer, impact: 'company', blocksWork: true, hasWorkaround: false };
    const before = (await ticketsOfAna()).length;

    const first = (await (await post(critical)).json()) as { ticketId: string };
    const again = await post(critical);
    expect(again.status).toBe(201);
    expect(await again.json()).toEqual(first);

    expect(await ticketsOfAna()).toHaveLength(before + 1);
    const events = await client.forActor(ANA.employeeId).getTicketEvents(first.ticketId);
    expect(events.map((e) => e.kind)).toEqual(['created', 'transferred']);
  });

  it('another response with the same problem → 409 with the number of the similar ticket', async () => {
    const { post, ticketsOfAna } = await setup();
    const first = (await (await post(printer)).json()) as { ticketId: string };
    const before = (await ticketsOfAna()).length;

    const res = await post(printer, { 'idempotency-key': 'forms-response-2' });
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toMatchObject({ code: 'possible_duplicate', ticketId: first.ticketId });
    expect(await ticketsOfAna()).toHaveLength(before);
  });

  it('suggests a help center article when there is a related one', async () => {
    const { post } = await setup();
    const vpn = {
      ...printer,
      category: 'network_vpn',
      title: 'VPN error 809',
      description: 'VPN shows error 809.',
    };
    const withArticle = await (await post({ ...vpn, email: 'elisa.prado@example.com' })).json();
    expect(withArticle).toMatchObject({ kbArticle: { id: 'kb-vpn-809', title: 'VPN error 809' } });

    const without = await (await post({ ...printer, title: 'Squeaky chair', description: 'Weird noise.' })).json();
    expect(without).not.toHaveProperty('kbArticle');
  });

  it('if only the article search fails, the ticket is opened anyway', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { client } = await setup();
    const { post } = await setup({
      serviceDesk: { ...client, searchArticles: () => Promise.reject(new Error('down')) },
    });
    const res = await post(printer);
    expect(res.status).toBe(201);
    expect(await res.json()).not.toHaveProperty('kbArticle');
  });

  it('service desk down → 503, so the script tries again later', async () => {
    const { post } = await setup({ down: true });
    const res = await post(printer);
    expect(res.status).toBe(503);
    expect((await errorOf(res)).code).toBe('service_desk_unavailable');
  });
});

describe('Google Workspace integration: report', () => {
  it('returns open, overdue and critical tickets from every employee, with no personal data', async () => {
    const { client, post, report } = await setup();
    await post({ ...printer, impact: 'team', blocksWork: true, hasWorkaround: false });

    const res = await report();
    expect(res.status).toBe(200);
    const body = (await res.json()) as WorkspaceReport;

    // Matches what a real analyst sees.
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
    expect(text).not.toContain('paper jam');
  });
});
