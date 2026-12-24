import { describe, expect, it } from 'vitest';
import { createGlpi, createMemoryOperationLog, createTicketDesk, type GlpiOptions } from '../src';
import { describeConnector } from '../src/contract-tests';
import { htmlToText, textToHtml } from '../src/glpi-text';
import { createFakeGlpi, NOW, type FakeGlpiOptions } from './fake-glpi';

const people = {
  employee: { id: '7', email: 'maria@acme.example' },
  colleague: { id: '8' },
  analyst: { id: '9' },
  now: NOW,
};
const SETTINGS = { groups: { N1: 1, N2: 2 }, categories: { hardware: 5, other: 6 } } as const;
describeConnector('GLPI 10, minimum', () => ({ ...createGlpi(createFakeGlpi({ version: 10 }).options), ...people }));
describeConnector('GLPI 11, with groups and categories', () => ({
  ...createGlpi({ ...createFakeGlpi().options, ...SETTINGS }),
  ...people,
}));

const TICKET = {
  type: 'INC',
  category: 'hardware',
  title: 'Printer does not print',
  description: 'The printer on the second floor prints blank pages.',
  priority: 'high',
  impact: 'team',
} as const;

function setup(fake: FakeGlpiOptions = {}, more: Partial<GlpiOptions> = {}) {
  const glpi = createFakeGlpi(fake);
  const system = createGlpi({ ...glpi.options, ...more });
  const desk = createTicketDesk({ ...system, operations: createMemoryOperationLog(), clock: glpi.options.clock! });
  return { glpi, ...system, desk, maria: desk.forActor('7', { viaAgent: true }), ivo: desk.forActor('9') };
}
const call = { actorId: '7', viaAgent: true };

describe('GLPI: nothing is written twice', () => {
  it('a ticket created without an answer is found, not created again', async () => {
    const { glpi, maria } = setup();
    glpi.loseNextAnswer(); // The first POST is the ticket.
    await expect(maria.createTicket(TICKET, 'draft-1')).rejects.toMatchObject({ kind: 'unavailable' });
    await maria.createTicket(TICKET, 'draft-1');
    expect(glpi.tickets.size).toBe(1);
  });

  it('a ticket that was saved but could not be read is not a refusal, and is not created again', async () => {
    const { glpi, maria } = setup();
    // The list before creating is empty anyway.
    glpi.hideTickets(true);
    await expect(maria.createTicket(TICKET, 'draft-1')).rejects.toMatchObject({ kind: 'unavailable' });
    glpi.hideTickets(false);
    await maria.createTicket(TICKET, 'draft-1');
    expect(glpi.tickets.size).toBe(1);
  });

  it.each([10, 11] as const)('GLPI %i: a comment with special characters is recognized', async (version) => {
    const { glpi, maria } = setup({ version });
    const { id } = await maria.createTicket(TICKET, 'draft-1');
    const body = 'Error <b>42</b> & "x"\n\n  C:\\temp \n&amp; é 😀 a < b > c &#38; http://x.example/?a=1&b=2';
    glpi.loseNextAnswer();
    await expect(maria.addComment(id, { body }, 'k')).rejects.toMatchObject({ kind: 'unavailable' });
    await maria.addComment(id, { body }, 'k');
    expect(glpi.tickets.get(Number(id))!.followups).toHaveLength(1);
    expect((await maria.getTicketEvents(id)).map((e) => e.body)).toEqual([body]);
  });

  it('a transfer without an answer is completed, with one group and one summary', async () => {
    const { glpi, maria } = setup({}, SETTINGS);
    const { id } = await maria.createTicket(TICKET, 'draft-1');
    await maria.transferTicket(id, { group: 'N1', summary: 'Printer, second floor.' }, 'k-1');
    glpi.loseNextAnswer();
    const n2 = { group: 'N2', summary: 'Urgent: contracts to print.' } as const;
    await expect(maria.transferTicket(id, n2, 'k-2')).rejects.toMatchObject({ kind: 'unavailable' });
    expect((await maria.transferTicket(id, n2, 'k-2')).assignedGroup).toBe('N2');
    const ticket = glpi.tickets.get(Number(id))!;
    expect(ticket.groups.map((g) => g.groups_id)).toEqual([2]);
    expect(ticket.followups).toHaveLength(2);
  });

  it('a session that ended is opened again, and the write is done once', async () => {
    const { glpi, maria } = setup();
    const { id } = await maria.createTicket(TICKET, 'draft-1');
    glpi.endSessions();
    await Promise.all([maria.addComment(id, { body: 'New toner.' }, 'k'), maria.listTickets(), maria.getTicket(id)]);
    expect(glpi.tickets.get(Number(id))!.followups).toHaveLength(1);
    expect(glpi.requests.filter((r) => r.path === '/initSession')).toHaveLength(2);
  });
});

describe('GLPI connector', () => {
  it('writes in the vocabulary of GLPI, in the name of the person', async () => {
    const { glpi, maria } = setup({}, { ...SETTINGS, appToken: 'app-1' });
    const { id } = await maria.createTicket(TICKET, 'draft-1');
    await maria.addComment(id, { body: 'New toner.' }, 'k');
    const [ticket, comment] = glpi.requests.filter((r) => r.method === 'POST');
    expect(ticket).toMatchObject({
      path: '/Ticket',
      body: {
        input: {
          ...{ name: TICKET.title, content: `<p>${TICKET.description}</p>`, type: 1, priority: 4, impact: 4 },
          ...{ itilcategories_id: 5, _users_id_requester: 7 },
        },
      },
    });
    expect(comment).toMatchObject({ path: '/ITILFollowup', body: { input: { items_id: Number(id), users_id: 7 } } });
    expect(glpi.requests.every((r) => r.headers.get('app-token') === 'app-1')).toBe(true);
    expect(await maria.getTicket(id)).toMatchObject({ category: 'hardware', priority: 'high', impact: 'team' });
  });

  it('a category without its own GLPI category uses the one of "other"', async () => {
    const { glpi, maria } = setup({}, SETTINGS);
    await maria.createTicket({ ...TICKET, category: 'email' }, 'draft-1');
    expect([...glpi.tickets.values()][0]?.input['itilcategories_id']).toBe(6);
  });

  it('a wrong id in the settings is said before anything is written', async () => {
    const { glpi, maria } = setup({}, { categories: { hardware: 99 } });
    await expect(maria.createTicket(TICKET, 'draft-1')).rejects.toMatchObject({
      message: "GLPI: the assistant's account cannot read ITILCategory 99 (hardware).",
    });
    expect(glpi.tickets.size).toBe(0);
  });

  it.each([
    [1024, 'Change the priority'],
    [65536, 'See all tickets'],
  ])('with only the right %i, says that it needs "%s"', async (rights, name) => {
    await expect(setup({ rights }).maria.listTickets()).rejects.toMatchObject({
      kind: 'forbidden',
      message: expect.stringContaining(name),
    });
  });

  it('reads the dates in the time zone of the server', async () => {
    // Same clock as the company (-3), then UTC, then India.
    for (const offsetMinutes of [-180, 0, 330]) {
      const { maria } = setup({ offsetMinutes });
      expect((await maria.createTicket(TICKET, 'draft-1')).createdAt).toBe(NOW.toISOString());
    }
  });

  it('with the clock of the company, follows the daylight saving time', async () => {
    const { glpi, maria } = setup({ offsetMinutes: 60 }, { timeZone: 'Europe/Lisbon' });
    glpi.setNow(new Date('2026-10-20T12:00:00Z')); // Summer: UTC+1.
    const { id } = await maria.createTicket(TICKET, 'draft-1');
    glpi.tickets.get(Number(id))!.openedAt = '2026-12-01 09:00:00'; // Winter: UTC.
    expect((await maria.getTicket(id)).createdAt).toBe('2026-12-01T09:00:00.000Z');
  });

  it('a ticket with two requesters belongs to both, and one with nobody to no one', async () => {
    const { glpi, desk, maria, ivo } = setup();
    const { id } = await maria.createTicket(TICKET, 'draft-1');
    const ticket = glpi.tickets.get(Number(id))!;
    ticket.requesters = [8, 7];
    expect((await maria.getTicket(id)).requesterId).toBe('7');
    expect((await desk.forActor('8').listTickets()).map((t) => t.id)).toEqual([id]);
    ticket.requesters = [];
    await expect(maria.getTicket(id)).rejects.toMatchObject({ kind: 'not_found' });
    expect((await ivo.getTicket(id)).requesterId).toBe('0');
  });

  it('private notes stay out of the history', async () => {
    const { glpi, maria } = setup();
    const { id } = await maria.createTicket(TICKET, 'draft-1');
    await maria.addComment(id, { body: 'New toner.' }, 'k');
    const [note] = glpi.tickets.get(Number(id))!.followups;
    glpi.tickets.get(Number(id))!.followups.push({ ...note, content: 'She broke it.', is_private: 1 });
    expect((await maria.getTicketEvents(id)).map((e) => e.body)).toEqual(['New toner.']);
  });

  it('resolves without a note, and reopens', async () => {
    const { glpi, maria, ivo } = setup();
    const { id } = await maria.createTicket(TICKET, 'draft-1');
    const resolved = await ivo.resolveTicket(id, {}, 'k-1');
    expect(resolved).toMatchObject({ status: 'resolved', resolvedAt: NOW.toISOString(), canReopen: true });
    expect(await maria.listTickets()).toEqual([]);
    const reopened = await maria.reopenTicket(id, { reason: 'Blank pages again.' }, 'k-2');
    expect(reopened).toMatchObject({ status: 'awaiting_analyst', resolvedAt: null });
    expect(glpi.tickets.get(Number(id))!.followups[0]).toMatchObject({ users_id: 7 });
  });

  it('an id that is not a number never reaches GLPI', async () => {
    const { glpi, connector, people } = setup();
    for (const id of ['..', '7/../8', '0', '-1', '1e3', '']) {
      await expect(connector.getTicket(call, id)).rejects.toMatchObject({ kind: 'not_found' });
      expect(await connector.listTickets(call, { requesterId: id, status: 'all', limit: 5 })).toEqual([]);
      expect(await people.findById(id)).toBeNull();
    }
    expect(glpi.requests).toEqual([]);
  });

  it('a wrong token is explained, and is not kept', async () => {
    const { maria } = setup({}, { userToken: 'wrong' });
    for (let i = 0; i < 2; i++) {
      await expect(maria.listTickets()).rejects.toMatchObject({
        kind: 'unauthorized',
        message: 'GLPI: parameter user_token seems invalid',
      });
    }
  });
});

describe('GLPI: the deadline', () => {
  const day = (d: number) => new Date(`2026-11-${String(d).padStart(2, '0')}T13:00:00Z`);
  /** A ticket opened on November 2, a Monday, and a way to look at it as time goes by. */
  async function opened(fake: FakeGlpiOptions = {}, more: Partial<GlpiOptions> = {}) {
    const all = setup(fake, more);
    all.glpi.setNow(day(2));
    const { id } = await all.maria.createTicket(TICKET, 'draft-1');
    const on = (d: number) => all.glpi.setNow(day(d));
    const start = async () => (await all.connector.getTicket(call, id)).slaReferenceAt;
    return { ...all, id, on, start };
  }

  it('restarts when an analyst answers in GLPI, and the ticket is no longer overdue', async () => {
    const { glpi, id, on, maria, ivo } = await opened();
    on(4);
    expect((await maria.getTicket(id)).sla.overdue).toBe(true);
    glpi.write(id, 'followups', 9);
    expect((await maria.getTicket(id)).sla.overdue).toBe(false);
    expect((await ivo.listTickets()).map((t) => t.sla.overdue)).toEqual([false]);
    on(6);
    expect((await maria.getTicket(id)).sla.overdue).toBe(true);
  });

  it('restarts when the analyst answers from the console', async () => {
    const { id, on, start, ivo } = await opened();
    on(4);
    await ivo.addComment(id, { body: 'We ordered a new part.' }, 'k');
    expect(await start()).toBe(day(4).toISOString());
  });

  it('a public task counts; private notes, other employees and the requester do not', async () => {
    const { glpi, id, on, start } = await opened();
    on(3);
    glpi.write(id, 'followups', 9, { is_private: 1 });
    glpi.write(id, 'tasks', 9, { is_private: 1 });
    glpi.write(id, 'followups', 7);
    glpi.write(id, 'followups', 8);
    expect(await start()).toBe(day(2).toISOString());
    on(4);
    glpi.write(id, 'tasks', 9);
    expect(await start()).toBe(day(4).toISOString());
  });

  it("an analyst's note on their own request is not a support reply", async () => {
    const { glpi, id, on, start } = await opened();
    glpi.tickets.get(Number(id))!.requesters = [7, 9];
    on(3);
    glpi.write(id, 'followups', 9);
    expect(await start()).toBe(day(2).toISOString());
  });

  it('a reply still counts after the analyst leaves the company', async () => {
    const { glpi, id, on, start } = await opened();
    on(3);
    glpi.write(id, 'followups', 20);
    expect(await start()).toBe(day(3).toISOString());
  });

  it('taking the ticket counts, but the assistant sending it to a group does not', async () => {
    const { glpi, id, on, start, maria } = await opened({}, SETTINGS);
    on(3);
    await maria.transferTicket(id, { group: 'N2', summary: 'Printer, second floor.' }, 'k');
    expect(await start()).toBe(day(2).toISOString());
    on(4);
    glpi.setStatus(id, 3, 'Prado Ivo (9)');
    expect(await start()).toBe(day(4).toISOString());
  });

  it('stops while the ticket is pending, and restarts when the employee answers in the chat', async () => {
    const { glpi, id, on, start, maria } = await opened();
    on(3);
    glpi.setStatus(id, 4, 'Prado Ivo (9)');
    on(10);
    expect((await maria.getTicket(id)).sla).toMatchObject({ paused: true, overdue: false });
    const answered = await maria.addComment(id, { body: 'It is the model X200.' }, 'k');
    expect(answered).toMatchObject({ status: 'awaiting_analyst', sla: { paused: false, overdue: false } });
    expect(await start()).toBe(day(10).toISOString());
  });

  it("an analyst's comment leaves a pending ticket pending", async () => {
    const { glpi, id, ivo } = await opened();
    glpi.setStatus(id, 4, 'Prado Ivo (9)');
    expect((await ivo.addComment(id, { body: 'Still waiting for you.' }, 'k')).status).toBe('awaiting_user');
  });

  it('restarts when the ticket is reopened', async () => {
    const { id, on, start, maria, ivo } = await opened();
    on(3);
    await ivo.resolveTicket(id, {}, 'k-1');
    on(5);
    await maria.reopenTicket(id, { reason: 'Blank pages again.' }, 'k-2');
    expect(await start()).toBe(day(5).toISOString());
  });

  it('without the right to see the history, the replies still count', async () => {
    const { glpi, id, on, start } = await opened({ seesLog: false });
    on(3);
    glpi.setStatus(id, 2, 'Prado Ivo (9)');
    expect(await start()).toBe(day(2).toISOString());
    glpi.write(id, 'followups', 9);
    expect(await start()).toBe(day(3).toISOString());
  });

  it('a ticket that did not change is not looked up again', async () => {
    const { glpi, id, on, start } = await opened();
    const lookups = () => glpi.requests.filter((r) => r.path.endsWith('/Log')).length;
    on(3);
    await start();
    const before = lookups();
    await start();
    expect(lookups()).toBe(before);
    glpi.write(id, 'followups', 9);
    expect(await start()).toBe(day(3).toISOString());
    // It changed this second and may change again without looking different.
    glpi.write(id, 'followups', 9);
    await start();
    expect(lookups()).toBe(before + 2);
  });
});

describe('GLPI: who can sign in', () => {
  it('only an active account, with that exact email and nobody else using it', async () => {
    const { people } = setup();
    expect(await people.findByEmail(' Maria@ACME.example ')).toMatchObject({ id: '7', name: 'Maria Lopes' });
    // "_" is a wildcard in the search of GLPI.
    for (const email of ['m_ria@acme.example', 'left@acme.example', 'contract@acme.example', 'twin@acme.example', '']) {
      expect(await people.findByEmail(email)).toBeNull();
    }
    expect(await people.findById('20')).toBeNull();
  });

  it('the analysts are the ones with the chosen profiles', async () => {
    const role = async (analystProfiles?: string[]) =>
      (await setup({}, analystProfiles ? { analystProfiles } : {}).people.findById('9'))?.role;
    expect(await role()).toBe('analyst');
    expect(await role(['technician'])).toBe('analyst');
    expect(await role(['Supervisor'])).toBe('employee');
  });
});

describe('GLPI text', () => {
  it('turns HTML written in GLPI into plain text', () => {
    const html =
      '<div>\r\n<p>Hello&nbsp;Ana,</p>\r\n<ul><li>one</li><li>two &gt; one</li></ul>it&#39;s <b>ok</b></div>';
    expect(htmlToText(html)).toBe("Hello Ana,\none\ntwo > one\nit's ok");
    expect(htmlToText('plain\ntext, 1 < 2')).toBe('plain\ntext, 1 < 2');
  });

  it.each(['<', '<a', '&', '&#', '\n', ' ', '<br', '</p', '>\r\n', '&amp;'])('is fast with 200,000 × %j', (piece) => {
    const text = piece.repeat(200_000);
    const start = performance.now();
    htmlToText(text);
    expect(htmlToText(textToHtml(text))).toBe(text.replaceAll('\r\n', '\n').trim());
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
