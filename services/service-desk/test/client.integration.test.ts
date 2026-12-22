import { createServiceDeskClient, ServiceDeskError, type RetryInfo } from '@sda/service-desk-client';
import { describe, expect, it } from 'vitest';
import { ANA, API_KEY, BRUNO, createTestServer, vpnTicket } from './helpers';

/** Real client talking to the real app, with no network: fetch → app.request. */
async function setup(chaos?: Parameters<typeof createTestServer>[0]) {
  const s = await createTestServer(chaos);
  const retries: RetryInfo[] = [];
  const client = createServiceDeskClient({
    baseUrl: 'http://service-desk.test',
    apiKey: API_KEY,
    fetch: (input, init) => Promise.resolve(s.app.request(String(input), init)),
    sleep: async () => {},
    onRetry: (info) => retries.push(info),
  });
  return { s, client, retries };
}

describe('typed client + service', () => {
  it('reads tickets and articles with validated types', async () => {
    const { client } = await setup();
    const ana = client.forActor(ANA, { viaAgent: true });
    const tickets = await ana.listTickets();
    expect(tickets.map((t) => t.id)).toContain('INC-20311');
    expect(tickets.find((t) => t.id === 'INC-20311')?.sla.overdue).toBe(true);
    expect((await client.searchArticles('vpn error 809'))[0]?.id).toBe('kb-vpn-809');
    expect(await client.findEmployeeByEmail('ana.souza@example.com')).toMatchObject({ id: ANA });
    expect(await client.findEmployeeByEmail('ninguem@example.com')).toBeNull();
  });

  it('business errors become a ServiceDeskError with a stable code', async () => {
    const { client } = await setup();
    const err = await client
      .forActor(ANA)
      .getTicket('INC-20330')
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ServiceDeskError);
    expect(err).toMatchObject({ kind: 'not_found', status: 404 });

    const reopen = await client
      .forActor(ANA)
      .reopenTicket('INC-19877', { reason: 'again' }, 'k-1')
      .catch((e: unknown) => e);
    expect(reopen).toMatchObject({ kind: 'conflict', code: 'reopen_window_expired' });
  });

  it('gets through a legacy outage with retries and creates the ticket only once', async () => {
    let now = 0;
    // The 1st call takes the service down for 1s; the client's "sleep" moves the clock forward.
    const randoms = [0.01];
    const s = await createTestServer({
      chaos: { failureRate: 0.5, outageMs: 1000, latencyMs: 0, now: () => now, random: () => randoms.shift() ?? 0.99 },
    });
    const retries: RetryInfo[] = [];
    const client = createServiceDeskClient({
      baseUrl: 'http://service-desk.test',
      apiKey: API_KEY,
      fetch: (input, init) => Promise.resolve(s.app.request(String(input), init)),
      sleep: async (ms) => {
        now += ms;
      },
      onRetry: (info) => retries.push(info),
    });

    const ticket = await client.forActor(ANA, { viaAgent: true }).createTicket(vpnTicket, 'draft-D-381');
    expect(ticket.id).toBe('INC-20517');
    expect(retries.length).toBeGreaterThanOrEqual(1);
    expect(retries[0]).toMatchObject({ reason: 'HTTP 503', method: 'POST' });

    const again = await client.forActor(ANA).createTicket(vpnTicket, 'draft-D-381');
    expect(again.id).toBe('INC-20517');
  });

  it('gives up after the limit and reports that it is unavailable', async () => {
    const { client, retries } = await setup({ chaos: { failureRate: 1, outageMs: 60_000, latencyMs: 0 } });
    const err = await client
      .forActor(BRUNO)
      .listTickets()
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'unavailable', status: 503 });
    expect(retries).toHaveLength(3);
  });
});
