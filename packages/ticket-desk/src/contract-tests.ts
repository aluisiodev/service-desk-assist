import { TicketSchema } from '@sda/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ConnectorCall, NewTicket, PeopleDirectory, TicketConnector } from './connector';
import { createTicketDesk, type TicketDesk } from './desk';
import { createMemoryOperationLog } from './operation-log';

export interface ConnectorUnderTest {
  readonly connector: TicketConnector;
  readonly people: PeopleDirectory;
  /** Two employees (not analysts) who exist in the system, and an analyst. */
  readonly employee: { readonly id: string; readonly email: string };
  readonly colleague: { readonly id: string };
  readonly analyst: { readonly id: string };
  /** Time used by the system, if it is fixed. */
  readonly now?: Date;
}

const PROJECTOR: Omit<NewTicket, 'requesterId'> = {
  type: 'INC',
  category: 'other',
  title: 'Projector flickers during presentations',
  description: 'The projector in room 4 flickers every few minutes since this morning.',
  priority: 'medium',
  priorityReason: 'There is a way around it.',
  impact: 'individual',
  source: 'agent',
};

/**
 * Tests that every connector must pass. A new connector calls it with a way to build a clean
 * system, real or simulated. See docs/connectors.md.
 */
export function describeConnector(name: string, setup: () => Promise<ConnectorUnderTest> | ConnectorUnderTest): void {
  describe(`connector contract: ${name}`, () => {
    let sut: ConnectorUnderTest;
    let desk: TicketDesk;
    let call: ConnectorCall;
    const open = (title = PROJECTOR.title, key = `key-${title}`) =>
      sut.connector.createTicket(call, { ...PROJECTOR, title, requesterId: sut.employee.id }, key);

    beforeEach(async () => {
      sut = await setup();
      call = { actorId: sut.employee.id, viaAgent: true };
      desk = createTicketDesk({
        connector: sut.connector,
        people: sut.people,
        operations: createMemoryOperationLog(),
        clock: () => sut.now ?? new Date(),
      });
    });

    it('creates an open ticket for the requester and finds it by number', async () => {
      const created = await open();
      expect(TicketSchema.parse(created)).toMatchObject({
        title: PROJECTOR.title,
        description: PROJECTOR.description,
        requesterId: sut.employee.id,
        priority: 'medium',
      });
      expect(await sut.connector.getTicket(call, created.id)).toMatchObject({ id: created.id, title: created.title });
      expect((await desk.forActor(sut.employee.id).listTickets()).map((t) => t.id)).toContain(created.id);
    });

    it('writes ticket numbers that the chat recognizes', async () => {
      const { id } = await open();
      const written = desk.numbers.written(id);
      expect(desk.numbers.normalize(id)).toBe(id);
      expect(desk.numbers.find(`Any news about ${written}?`)).toBe(id);
      expect(desk.numbers.isSelection(`${id} · Projector`)).toBe(true);
      expect(desk.numbers.readComment(`${written}: it now happens in room 5 too`)).toEqual({
        id,
        body: 'it now happens in room 5 too',
      });
    });

    it('answers not_found for a number that does not exist', async () => {
      const { id } = await open();
      const missing = id.replace(/\d+$/, '99999999');
      await expect(sut.connector.getTicket(call, missing)).rejects.toMatchObject({ kind: 'not_found' });
    });

    it('lists the tickets of one person only', async () => {
      const { id } = await open();
      const query = { status: 'all', limit: 50 } as const;
      const own = await sut.connector.listTickets(call, { ...query, requesterId: sut.employee.id });
      expect(own.map((t) => t.id)).toContain(id);
      expect(own.every((t) => t.requesterId === sut.employee.id)).toBe(true);

      const colleague = { actorId: sut.colleague.id, viaAgent: true };
      const others = await sut.connector.listTickets(colleague, { ...query, requesterId: sut.colleague.id });
      expect(others.map((t) => t.id)).not.toContain(id);
    });

    it('adds information to a ticket', async () => {
      const { id } = await open();
      const updated = await sut.connector.addComment(call, id, 'It now happens in room 5 too.', 'key-comment');
      expect(updated.id).toBe(id);
      if (sut.connector.getHistory) {
        const bodies = (await sut.connector.getHistory(call, id)).map((e) => e.body);
        expect(bodies).toContain('It now happens in room 5 too.');
      }
    });

    it('finds people by email and by id', async () => {
      const { employee, analyst } = sut;
      expect(await sut.people.findByEmail(employee.email)).toMatchObject({ id: employee.id, role: 'employee' });
      expect(await sut.people.findById(analyst.id)).toMatchObject({ id: analyst.id, role: 'analyst' });
      expect(await sut.people.findByEmail('nobody@example.com')).toBeNull();
      expect(await sut.people.findById('nobody')).toBeNull();
    });

    it("hides someone else's ticket, except from an analyst", async () => {
      const { id } = await open();
      const colleague = desk.forActor(sut.colleague.id);
      await expect(colleague.getTicket(id)).rejects.toMatchObject({ kind: 'not_found' });
      await expect(colleague.addComment(id, { body: 'Let me see it' }, 'k')).rejects.toMatchObject({
        kind: 'not_found',
      });
      expect((await colleague.listTickets({ status: 'all' })).map((t) => t.id)).not.toContain(id);

      const analyst = desk.forActor(sut.analyst.id);
      expect((await analyst.getTicket(id)).id).toBe(id);
      expect((await analyst.listTickets({ requesterId: sut.employee.id })).map((t) => t.id)).toContain(id);
    });

    it('never creates two tickets with the same key, and refuses an almost identical one', async () => {
      const me = desk.forActor(sut.employee.id, { viaAgent: true });
      const first = await me.createTicket(PROJECTOR, 'draft-1');
      expect((await me.createTicket(PROJECTOR, 'draft-1')).id).toBe(first.id);
      await expect(me.createTicket(PROJECTOR, 'draft-2')).rejects.toMatchObject({
        code: 'possible_duplicate',
        details: { ticketId: first.id },
      });
      const other = await me.createTicket({ ...PROJECTOR, confirmedNotDuplicate: true }, 'draft-3');
      expect(other.id).not.toBe(first.id);
    });

    it('sends the case to the analysts, with the summary, whatever the system supports', async () => {
      const { id } = await open();
      const me = desk.forActor(sut.employee.id, { viaAgent: true });
      const moved = await me.transferTicket(id, { group: 'N2', summary: 'Room 4 projector, client meeting.' }, 'k-n2');
      expect(moved.id).toBe(id);
      if (sut.connector.transferTicket) expect(moved.assignedGroup).toBe('N2');
      if (sut.connector.getHistory) {
        const history = (await me.getTicketEvents(id)).map((e) => e.body).join('\n');
        expect(history).toContain('Room 4 projector, client meeting.');
      }
    });

    it('lets only an analyst resolve a ticket, when the system supports it', async () => {
      const { id } = await open();
      const note = 'Replaced the projector cable.';
      const refused = { kind: 'forbidden' };
      await expect(desk.forActor(sut.employee.id).resolveTicket(id, { note }, 'k-1')).rejects.toMatchObject(refused);
      const assistant = desk.forActor(sut.analyst.id, { viaAgent: true });
      await expect(assistant.resolveTicket(id, { note }, 'k-2')).rejects.toMatchObject(refused);

      const analyst = desk.forActor(sut.analyst.id);
      expect(desk.canResolve).toBe(sut.connector.resolveTicket !== undefined);
      if (!desk.canResolve) {
        const unsupported = { code: 'resolve_not_supported' };
        await expect(analyst.resolveTicket(id, { note }, 'k-3')).rejects.toMatchObject(unsupported);
        return;
      }
      expect(await analyst.resolveTicket(id, { note }, 'k-3')).toMatchObject({ id, status: 'resolved' });
      expect((await analyst.resolveTicket(id, { note }, 'k-3')).status).toBe('resolved');
      await expect(analyst.resolveTicket(id, {}, 'k-4')).rejects.toMatchObject({ code: 'ticket_closed' });
      if (sut.connector.getHistory) {
        const bodies = (await analyst.getTicketEvents(id)).map((e) => e.body);
        expect(bodies.filter((body) => body === note)).toHaveLength(1);
      }
    });
  });
}
