import { describe, expect, it } from 'vitest';
import {
  createHttpApi,
  createMemoryOperationLog,
  createTicketDesk,
  HTTP_API_FEATURES,
  type HttpApiFeature,
  type OperationLog,
} from '../src';
import { describeConnector } from '../src/contract-tests';
import { createFakeTicketApi, NOW } from './fake-ticket-api';

const people = {
  employee: { id: '7', email: 'maria@acme.example' },
  colleague: { id: '8' },
  analyst: { id: '9' },
  now: NOW,
};
describeConnector('HTTP API, minimum', () => ({ ...createHttpApi(createFakeTicketApi().options), ...people }));
describeConnector('HTTP API, every feature', () => ({
  ...createHttpApi(createFakeTicketApi(HTTP_API_FEATURES).options),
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

function setup(features: HttpApiFeature[] = [], operations: OperationLog = createMemoryOperationLog()) {
  const api = createFakeTicketApi(features);
  const desk = createTicketDesk({ ...createHttpApi(api.options), operations, clock: () => NOW });
  return { api, desk, maria: desk.forActor('7', { viaAgent: true }) };
}

describe('lost answers never open a second ticket', () => {
  it.each([{ features: [] }, { features: ['idempotency' as const] }])('features: $features', async ({ features }) => {
    const { api, maria } = setup(features);
    api.loseNextAnswer();
    const first = await maria.createTicket(TICKET, 'draft-1').catch((err: unknown) => err);
    // Without idempotency the error reaches the person, who confirms again with the same key.
    if (features.length === 0) expect(first).toMatchObject({ kind: 'unavailable' });
    const ticket = await maria.createTicket(TICKET, 'draft-1');
    expect(ticket.id).toBe('1000');
    expect(api.tickets.size).toBe(1);
  });

  it('a comment saved without an answer is not repeated when the history shows it', async () => {
    const { api, maria } = setup(['history']);
    const { id } = await maria.createTicket(TICKET, 'draft-1');
    api.loseNextAnswer();
    await expect(maria.addComment(id, { body: 'Toner is new.' }, 'k')).rejects.toMatchObject({ kind: 'unavailable' });
    await maria.addComment(id, { body: 'Toner is new.' }, 'k');
    expect(api.events.get(id)).toHaveLength(1);
  });

  it('a ticket resolved without an answer is not resolved twice, not even after it is reopened', async () => {
    const { api, desk, maria } = setup(['history', 'reopen', 'resolve']);
    const { id } = await maria.createTicket(TICKET, 'draft-1');
    const ivo = desk.forActor('9');
    api.loseNextAnswer();
    await expect(ivo.resolveTicket(id, { note: 'New toner.' }, 'k')).rejects.toMatchObject({ kind: 'unavailable' });
    expect((await ivo.resolveTicket(id, { note: 'New toner.' }, 'k')).status).toBe('resolved');
    expect(api.events.get(id)).toHaveLength(1);

    await maria.reopenTicket(id, { reason: 'Blank pages again.' }, 'k-reopen');
    expect((await ivo.resolveTicket(id, { note: 'New toner.' }, 'k')).status).toBe('awaiting_analyst');
    expect((await ivo.resolveTicket(id, { note: 'New drum.' }, 'k-2')).status).toBe('resolved');
  });

  it('two confirmations at the same time create one ticket', async () => {
    const { api, maria } = setup();
    const results = await Promise.allSettled([
      maria.createTicket(TICKET, 'draft-1'),
      maria.createTicket(TICKET, 'draft-1'),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(api.tickets.size).toBe(1);
  });

  it('a refused operation releases the key', async () => {
    const { maria } = setup();
    const { id } = await maria.createTicket(TICKET, 'draft-1');
    await expect(maria.createTicket(TICKET, 'draft-2')).rejects.toMatchObject({ code: 'possible_duplicate' });
    const second = await maria.createTicket({ ...TICKET, confirmedNotDuplicate: true }, 'draft-2');
    expect(second.id).not.toBe(id);
  });
});

describe('HTTP API connector', () => {
  it('fills in what a simple system does not have', async () => {
    const { maria } = setup();
    const ticket = await maria.createTicket(TICKET, 'draft-1');
    expect(ticket).toMatchObject({
      id: '1000',
      requesterId: '7',
      type: 'INC',
      category: 'other',
      assignedGroup: null,
      sla: { overdue: false, paused: false },
      canReopen: false,
    });
  });

  it('only sends the idempotency key to a system that honors it', async () => {
    for (const features of [[], ['idempotency' as const]]) {
      const { api, maria } = setup(features);
      await maria.createTicket(TICKET, 'draft-1');
      const post = api.requests.find((r) => r.method === 'POST');
      expect(post?.headers.get('idempotency-key')).toBe(features.length ? 'draft-1' : null);
    }
  });

  it('without "reopen", never offers it', async () => {
    for (const reopen of [false, true]) {
      const { api, maria } = setup(reopen ? ['reopen'] : []);
      const { id } = await maria.createTicket(TICKET, 'draft-1');
      Object.assign(api.tickets.get(id)!, { status: 'resolved', resolvedAt: '2026-10-26T18:00:00-03:00' });
      expect((await maria.getTicket(id)).canReopen).toBe(reopen);
      expect(await maria.findSimilar({ text: TICKET.title })).toHaveLength(reopen ? 1 : 0);
      const result = maria.reopenTicket(id, { reason: 'It happened again.' }, 'k');
      if (reopen) expect((await result).status).toBe('awaiting_analyst');
      else await expect(result).rejects.toMatchObject({ code: 'reopen_not_supported' });
    }
  });

  it('keeps the privacy even if the system ignores the filters', async () => {
    const { api, desk, maria } = setup();
    const { id } = await maria.createTicket(TICKET, 'draft-1');
    api.ignoreFilters();
    expect((await maria.listTickets()).map((t) => t.id)).toEqual([id]);
    expect(await desk.forActor('8').listTickets({ status: 'all' })).toEqual([]);
    expect(await desk.forActor('8').findSimilar({ text: TICKET.title })).toEqual([]);
    // The API answered with the first person of the list: that is not who is signing in.
    expect(await desk.findEmployeeByEmail('paulo@acme.example')).toBeNull();
  });

  it('through the assistant, even an analyst only sees their own tickets', async () => {
    const { desk, maria } = setup();
    const { id } = await maria.createTicket(TICKET, 'draft-1');
    await expect(desk.forActor('9', { viaAgent: true }).getTicket(id)).rejects.toMatchObject({ kind: 'not_found' });
    expect((await desk.forActor('9').getTicket(id)).id).toBe(id);
  });

  it('an id that could change the address never reaches the system', async () => {
    const { api, maria } = setup();
    for (const id of ['..', '../people/9', 'a b', '']) {
      await expect(maria.getTicket(id)).rejects.toMatchObject({ kind: 'not_found' });
    }
    expect(api.requests).toEqual([]);
  });

  it('says which field is wrong when the answer is outside the contract', async () => {
    const { api, maria } = setup();
    const { id } = await maria.createTicket(TICKET, 'draft-1');
    api.tickets.get(id)!['status'] = 'Doing';
    await expect(maria.getTicket(id)).rejects.toMatchObject({
      kind: 'invalid_response',
      message: expect.stringContaining('ticket.status'),
    });
  });

  it('searches articles only when the system has them', async () => {
    expect(await setup().desk.searchArticles('password')).toEqual([]);
    expect(await setup(['articles']).desk.searchArticles('password')).toMatchObject([{ id: '1', category: 'other' }]);
  });
});
