import { beforeEach, describe, expect, it } from 'vitest';
import { ANA, BRUNO, createTestServer, DIEGO, RAFAEL, vpnTicket, type TestServer } from './helpers';

type Json = Record<string, any>;
const json = async (res: Response): Promise<Json> => (await res.json()) as Json;

let s: TestServer;
beforeEach(async () => {
  s = await createTestServer();
});

describe('authentication', () => {
  it('requires the API key', async () => {
    const res = await s.app.request('/tickets', { headers: { 'x-actor-id': ANA } });
    expect(res.status).toBe(401);
  });

  it('requires knowing on whose behalf the call is made', async () => {
    const res = await s.call('/tickets');
    expect(res.status).toBe(401);
  });

  it('health requires nothing', async () => {
    expect((await s.app.request('/health')).status).toBe(200);
  });
});

describe("privacy: one employee's tickets never show up for another", () => {
  it('lists only the open tickets of the employee', async () => {
    const body = await json(await s.call('/tickets', { actor: ANA }));
    const ids = body.tickets.map((t: Json) => t.id).sort();
    expect(ids).toEqual(['INC-20298', 'INC-20311', 'REQ-10442']);
  });

  it("answers 404 (not 403) for someone else's ticket", async () => {
    const res = await s.call('/tickets/INC-20330', { actor: ANA });
    expect(res.status).toBe(404);
    expect((await s.call('/tickets/INC-20330/events', { actor: ANA })).status).toBe(404);
  });

  it("employees cannot list someone else's tickets even when asking explicitly", async () => {
    const res = await s.call(`/tickets?requesterId=${BRUNO}`, { actor: ANA });
    expect(res.status).toBe(403);
  });

  it("employees cannot comment on or transfer someone else's ticket", async () => {
    expect((await s.call('/tickets/INC-20330/comments', { actor: ANA, body: { body: 'oi' } })).status).toBe(404);
    expect(
      (
        await s.call('/tickets/INC-20330/transfer', {
          actor: ANA,
          body: { group: 'N2', summary: 'any summary here' },
        })
      ).status,
    ).toBe(404);
  });

  it("the duplicate search does not leak other people's tickets (Bruno has one about VPN 809)", async () => {
    const body = await json(
      await s.call('/tickets/similar?text=vpn%20error%20809&category=network_vpn', { actor: ANA }),
    );
    expect(body.matches).toEqual([]);
  });

  it('analysts see tickets from any employee', async () => {
    const body = await json(await s.call(`/tickets?requesterId=${BRUNO}`, { actor: RAFAEL }));
    expect(body.tickets.map((t: Json) => t.id)).toEqual(['INC-20330']);
  });
});

describe('reading tickets with a computed deadline', () => {
  it('INC-20311 is overdue (no reply for 6 days, 3-business-day deadline)', async () => {
    const { ticket } = await json(await s.call('/tickets/inc-20311', { actor: ANA }));
    expect(ticket.id).toBe('INC-20311');
    expect(ticket.sla).toMatchObject({ overdue: true, target: '3 business days', paused: false });
  });

  it('a ticket waiting for the employee has its clock paused', async () => {
    const { ticket } = await json(await s.call('/tickets/INC-20325', { actor: DIEGO }));
    expect(ticket.sla).toMatchObject({ paused: true, overdue: false });
  });

  it('marks what can be reopened', async () => {
    const { tickets } = await json(await s.call('/tickets?status=closed', { actor: ANA }));
    const reopenable = tickets.filter((t: Json) => t.canReopen).map((t: Json) => t.id);
    expect(reopenable).toEqual(['INC-20150']);
  });

  it('validates the filter', async () => {
    expect((await s.call('/tickets?status=anything', { actor: ANA })).status).toBe(400);
  });
});

describe('opening a ticket', () => {
  it('creates with a sequential number, a deadline and an opening event made by the agent', async () => {
    const res = await s.call('/tickets', { actor: ANA, body: vpnTicket, headers: { 'x-actor-via': 'agent' } });
    expect(res.status).toBe(201);
    const { ticket } = await json(res);
    expect(ticket).toMatchObject({
      id: 'INC-20517',
      requesterId: ANA,
      status: 'awaiting_analyst',
      priority: 'high',
      source: 'agent',
    });
    expect(ticket.sla.dueAt).toBe(new Date('2026-10-27T14:00:00-03:00').toISOString());

    const { events } = await json(await s.call('/tickets/INC-20517/events', { actor: ANA }));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'created', actorType: 'agent', actorId: ANA });
  });

  it('numbers requests separately', async () => {
    const res = await s.call('/tickets', {
      actor: ANA,
      body: {
        ...vpnTicket,
        type: 'REQ',
        category: 'software',
        title: 'Install Power BI Desktop',
        description: 'I need Power BI Desktop for the month-end closing reports.',
        priority: 'low',
      },
    });
    expect((await json(res)).ticket.id).toBe('REQ-10461');
  });

  it('rejects incomplete data with details', async () => {
    const res = await s.call('/tickets', { actor: ANA, body: { ...vpnTicket, title: 'VPN', impact: undefined } });
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.error.code).toBe('validation_error');
    expect(body.error.details.map((d: Json) => d.path)).toEqual(expect.arrayContaining(['title', 'impact']));
  });

  it("employees cannot open a ticket on someone else's behalf", async () => {
    const res = await s.call('/tickets', { actor: ANA, body: { ...vpnTicket, requesterId: BRUNO } });
    expect(res.status).toBe(403);
  });

  it('blocks a duplicate of an open ticket and allows it after confirmation', async () => {
    const dup = {
      ...vpnTicket,
      category: 'hardware',
      title: 'Laptop slow after Windows update',
      description: 'The laptop has been slow overall since the Windows update.',
      priority: 'medium',
    };
    const blocked = await s.call('/tickets', { actor: ANA, body: dup });
    expect(blocked.status).toBe(409);
    expect((await json(blocked)).error).toMatchObject({
      code: 'possible_duplicate',
      details: { ticketId: 'INC-20311' },
    });

    const allowed = await s.call('/tickets', { actor: ANA, body: { ...dup, confirmedNotDuplicate: true } });
    expect(allowed.status).toBe(201);
  });
});

describe('idempotency (safe retry after an outage)', () => {
  it('the same Idempotency-Key returns the same ticket without creating another', async () => {
    const headers = { 'idempotency-key': 'draft-D-381' };
    const first = await json(await s.call('/tickets', { actor: ANA, body: vpnTicket, headers }));
    const replay = await s.call('/tickets', { actor: ANA, body: vpnTicket, headers });
    expect(replay.headers.get('idempotent-replay')).toBe('true');
    expect((await json(replay)).ticket.id).toBe(first.ticket.id);

    const { tickets } = await json(await s.call('/tickets', { actor: ANA }));
    expect(tickets.filter((t: Json) => t.title === vpnTicket.title)).toHaveLength(1);
  });

  it('identical requests at the same time also create a single ticket', async () => {
    const headers = { 'idempotency-key': 'simultaneo' };
    const send = () => s.call('/tickets', { actor: ANA, body: vpnTicket, headers });
    const replies = await Promise.all([send(), send(), send()]);

    expect(replies.map((r) => r.status)).toEqual([201, 201, 201]);
    const ids = await Promise.all(replies.map(async (r) => (await json(r)).ticket.id));
    expect(new Set(ids).size).toBe(1);
  });

  it('the key is per employee', async () => {
    const headers = { 'idempotency-key': 'same-key' };
    const a = await json(await s.call('/tickets', { actor: ANA, body: vpnTicket, headers }));
    const b = await json(
      await s.call('/tickets', { actor: DIEGO, body: { ...vpnTicket, title: 'Outlook freezes on startup' }, headers }),
    );
    expect(a.ticket.id).not.toBe(b.ticket.id);
    expect(b.ticket.requesterId).toBe(DIEGO);
  });

  it('does not reuse the key in another operation', async () => {
    const headers = { 'idempotency-key': 'k1' };
    await s.call('/tickets', { actor: ANA, body: vpnTicket, headers });
    const res = await s.call('/tickets/INC-20311/comments', { actor: ANA, body: { body: 'more info' }, headers });
    expect(res.status).toBe(422);
  });
});

describe('updating, reopening and transferring', () => {
  it('adds information to an open ticket', async () => {
    const res = await s.call('/tickets/INC-20311/comments', {
      actor: ANA,
      body: { body: 'Now Excel also freezes on startup.' },
    });
    expect(res.status).toBe(200);
    const { events } = await json(await s.call('/tickets/INC-20311/events', { actor: ANA }));
    expect(events.at(-1)).toMatchObject({ kind: 'comment', body: 'Now Excel also freezes on startup.' });
  });

  it("the employee's reply sends the ticket back to the queue and restarts the clock", async () => {
    const { ticket } = await json(
      await s.call('/tickets/INC-20325/comments', { actor: DIEGO, body: { body: 'Windows 11, screenshot attached.' } }),
    );
    expect(ticket.status).toBe('awaiting_analyst');
    expect(ticket.sla.paused).toBe(false);
  });

  it('does not comment on a resolved ticket and points to reopening', async () => {
    const res = await s.call('/tickets/INC-20150/comments', { actor: ANA, body: { body: 'It got locked again' } });
    expect(res.status).toBe(409);
    expect((await json(res)).error).toMatchObject({ code: 'ticket_closed', details: { canReopen: true } });
  });

  it('reopens a ticket resolved up to 7 days ago', async () => {
    const res = await s.call('/tickets/INC-20150/reopen', { actor: ANA, body: { reason: 'SAP locked me out again.' } });
    expect(res.status).toBe(200);
    const { ticket } = await json(res);
    expect(ticket).toMatchObject({ status: 'awaiting_analyst', resolvedAt: null, canReopen: false });
  });

  it('does not reopen after 7 days', async () => {
    const res = await s.call('/tickets/INC-19877/reopen', { actor: ANA, body: { reason: 'It stopped again.' } });
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('reopen_window_expired');
  });

  it('transfers to a group along with the summary', async () => {
    const summary = 'Ticket overdue by 3 business days; the employee asked to talk to an analyst.';
    const { ticket } = await json(
      await s.call('/tickets/INC-20311/transfer', { actor: ANA, body: { group: 'N2', summary } }),
    );
    expect(ticket.assignedGroup).toBe('N2');
    const { events } = await json(await s.call('/tickets/INC-20311/events', { actor: ANA }));
    expect(events.at(-1)).toMatchObject({ kind: 'transferred' });
    expect(events.at(-1).body).toContain(summary);
  });

  it('only analysts change the status; taking it records the assignee and resolving it allows reopening', async () => {
    expect((await s.call('/tickets/INC-20311/status', { actor: ANA, body: { status: 'resolved' } })).status).toBe(403);

    const taken = await json(
      await s.call('/tickets/INC-20311/status', { actor: RAFAEL, body: { status: 'in_progress' } }),
    );
    expect(taken.ticket).toMatchObject({ status: 'in_progress', assigneeId: RAFAEL });
    expect(taken.ticket.sla.overdue).toBe(false);

    const resolved = await json(
      await s.call('/tickets/INC-20311/status', { actor: RAFAEL, body: { status: 'resolved' } }),
    );
    expect(resolved.ticket.canReopen).toBe(true);
  });
});
