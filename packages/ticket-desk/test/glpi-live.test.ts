import { randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { createGlpi, createMemoryOperationLog, createTicketDesk } from '../src';
import { describeConnector } from '../src/contract-tests';

/**
 * The same tests against a real GLPI, only when these variables exist. They create people and tickets,
 * so use an installation made for this (docs/glpi.md):
 *
 *   GLPI_TEST_URL          http://localhost:8080
 *   GLPI_TEST_TOKEN        API token of an account with the Supervisor profile, like the assistant's
 *   GLPI_TEST_ADMIN_TOKEN  API token of a Super-Admin, who creates the people
 */
const { GLPI_TEST_URL: url = '', GLPI_TEST_TOKEN: token = '', GLPI_TEST_ADMIN_TOKEN: adminToken = '' } = process.env;

async function admin(path: string, headers: Record<string, string>, input?: object, method = 'POST') {
  const response = await fetch(`${url}/apirest.php${path}`, {
    method: input ? method : 'GET',
    headers: { 'content-type': 'application/json', ...headers },
    ...(input ? { body: JSON.stringify({ input }) } : {}),
  });
  const body = (await response.json()) as never;
  if (!response.ok) throw new Error(`${path}: ${JSON.stringify(body)}`);
  return body;
}

describe.skipIf(!url || !token || !adminToken)('real GLPI', () => {
  let add: (type: string, input: object) => Promise<number>;
  let update: (type: string, id: string, input: object) => Promise<unknown>;
  let profiles: { id: number; name: string }[];
  let groups: { N1: number; N2: number };
  let categories: { other: number };

  beforeAll(async () => {
    const { session_token } = await admin('/initSession', { authorization: `user_token ${adminToken}` });
    const session = { 'session-token': session_token };
    add = async (type, input) => ((await admin(`/${type}`, session, input)) as { id: number }).id;
    update = (type, id, input) => admin(`/${type}/${id}`, session, input, 'PUT');
    profiles = await admin('/Profile?range=0-99', session);
    const all = { entities_id: 0, is_recursive: 1 };
    const tag = randomBytes(3).toString('hex');
    groups = {
      N1: await add('Group', { ...all, name: `N1 & ${tag}` }),
      N2: await add('Group', { ...all, name: `N2 & ${tag}` }),
    };
    categories = { other: await add('ITILCategory', { ...all, name: `General > ${tag}` }) };
  });

  async function person(profile: string) {
    const name = `test_${randomBytes(5).toString('hex')}`;
    const email = `${name}@acme.example`;
    const password = `${randomBytes(12).toString('hex')}-Aa1!`;
    const id = await add('User', {
      ...{ name, firstname: 'Test', realname: "D'Ávila & Co", password, password2: password },
      ...{ _useremails: { '-1': email }, _entities_id: 0, _is_recursive: 1 },
      _profiles_id: profiles.find((p) => p.name === profile)!.id,
    });
    return { id: String(id), email };
  }

  /** New people every time, so each test starts with no tickets. */
  async function setup(more = {}) {
    const glpi = createGlpi({ baseUrl: url, userToken: token, timeZone: 'America/Sao_Paulo', ...more });
    const [employee, colleague, analyst] = [
      await person('Self-Service'),
      await person('Self-Service'),
      await person('Technician'),
    ];
    return { ...glpi, employee, colleague, analyst };
  }

  describeConnector('real GLPI, minimum', () => setup());
  describeConnector('real GLPI, with groups and categories', () => setup({ groups, categories }));

  const TICKET = {
    type: 'REQ',
    category: 'other',
    title: 'Ação & <b>"reação"</b> \\ \'x\' 😀',
    impact: 'individual',
    description: 'Line 1 & <b>x</b>\n\n  C:\\temp \n&amp; é 😀 a < b http://x.example/?a=1&b=2',
  } as const;

  it('keeps every priority, text and date', async () => {
    const { employee, ...system } = await setup({ groups, categories });
    const desk = createTicketDesk({ ...system, operations: createMemoryOperationLog() });
    const me = desk.forActor(employee.id, { viaAgent: true });
    for (const priority of ['critical', 'high', 'medium', 'low'] as const) {
      const input = { ...TICKET, priority, confirmedNotDuplicate: true };
      const ticket = await me.createTicket(input, `k-${priority}`);
      expect(ticket).toMatchObject({ ...TICKET, priority, status: 'awaiting_analyst' });
      expect(Math.abs(Date.parse(ticket.createdAt) - Date.now())).toBeLessThan(60_000);
      await me.addComment(ticket.id, { body: TICKET.description }, `k-comment-${priority}`);
      expect((await me.getTicketEvents(ticket.id)).map((e) => e.body)).toEqual([TICKET.description]);
    }
  });

  it('does not create or comment again when the answer is lost', async () => {
    let lose = '';
    const lossy: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (init?.method === 'POST' && lose && String(input).endsWith(lose)) {
        lose = '';
        await response.text();
        throw new TypeError('connection lost');
      }
      return response;
    };
    const { employee, ...system } = await setup({ fetch: lossy });
    const desk = createTicketDesk({ ...system, operations: createMemoryOperationLog() });
    const me = desk.forActor(employee.id, { viaAgent: true });
    const input = { ...TICKET, priority: 'medium' } as const;
    lose = '/Ticket';
    await expect(me.createTicket(input, 'k')).rejects.toMatchObject({ kind: 'unavailable' });
    const { id } = await me.createTicket(input, 'k');
    expect(await me.listTickets({ status: 'all' })).toHaveLength(1);
    lose = '/ITILFollowup';
    await expect(me.addComment(id, { body: TICKET.description }, 'k-2')).rejects.toMatchObject({ kind: 'unavailable' });
    await me.addComment(id, { body: TICKET.description }, 'k-2');
    expect(await me.getTicketEvents(id)).toHaveLength(1);
  });

  it('restarts the deadline when support answers, takes the ticket or gets an answer', async () => {
    const { employee, colleague, analyst, connector } = await setup({ groups, categories });
    const call = { actorId: employee.id, viaAgent: true };
    const { id, createdAt } = await connector.createTicket(
      call,
      { ...TICKET, priority: 'medium', source: 'agent', requesterId: employee.id },
      'k',
    );
    const wait = () => new Promise((resolve) => setTimeout(resolve, 1_100));
    let last = createdAt;
    const expectStart = async (restarts: boolean) => {
      const { slaReferenceAt } = await connector.getTicket(call, id);
      if (restarts) expect(Date.parse(slaReferenceAt)).toBeGreaterThan(Date.parse(last));
      else expect(slaReferenceAt).toBe(last);
      last = slaReferenceAt;
      await wait();
    };
    const note = (users_id: string, more = {}) =>
      add('ITILFollowup', {
        itemtype: 'Ticket',
        items_id: Number(id),
        content: 'x',
        users_id: Number(users_id),
        ...more,
      });
    await expectStart(false);
    await connector.transferTicket!(call, id, { group: 'N2', summary: 'Room 4 projector.' }, 'k-2');
    await note(employee.id);
    await note(colleague.id);
    await note(analyst.id, { is_private: 1 });
    await expectStart(false);
    await note(analyst.id);
    await expectStart(true);
    await add('TicketTask', { tickets_id: Number(id), content: 'x', users_id: Number(analyst.id), state: 1 });
    await expectStart(true);
    await update('Ticket', id, { status: 4 });
    expect((await connector.getTicket(call, id)).status).toBe('awaiting_user');
    await wait();
    expect((await connector.addComment(call, id, 'Here it is.', 'k-3')).status).toBe('in_progress');
    await expectStart(true);
    await connector.resolveTicket!({ actorId: analyst.id, viaAgent: false }, id, undefined, 'k-4');
    await wait();
    await connector.reopenTicket!(call, id, 'Again.', 'k-5');
    await expectStart(true);
  }, 20_000);

  it('resolves, reopens and resolves again', async () => {
    const { employee, analyst, ...system } = await setup();
    const desk = createTicketDesk({ ...system, operations: createMemoryOperationLog() });
    const me = desk.forActor(employee.id, { viaAgent: true });
    const { id } = await me.createTicket({ ...TICKET, priority: 'low' }, 'k');
    const solved = await desk.forActor(analyst.id).resolveTicket(id, {}, 'k-1');
    expect(solved).toMatchObject({ status: 'resolved', canReopen: true });
    expect(await me.listTickets()).toEqual([]);
    const reopened = await me.reopenTicket(id, { reason: 'It happened again.' }, 'k-2');
    expect(['awaiting_analyst', 'in_progress']).toContain(reopened.status);
    expect((await desk.forActor(analyst.id).resolveTicket(id, { note: 'Done.' }, 'k-3')).status).toBe('resolved');
  });
});
