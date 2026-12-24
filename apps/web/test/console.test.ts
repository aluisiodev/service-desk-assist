import { beforeEach, describe, expect, it } from 'vitest';
import type { TicketSummary } from '@/lib/chat';
import {
  allowedActions,
  compareQueueItems,
  leftNothingInTicket,
  matchesFilter,
  queueBadge,
  replyTicket,
  replyTicketOptions,
  type QueueItem,
} from '@/lib/console';
import type { AgentReply, AgentResponder } from '@/server/agent/types';
import { ConsoleService } from '@/server/console/service';
import { ConversationService } from '@/server/conversations/service';
import type { TicketDesk } from '@sda/ticket-desk';
import { ANA, createConversationRepo, createServiceDesk, databaseOf, draftsFor, JULIANA, NOW, RAFAEL } from './helpers';
import { silentLogger } from '@/server/log';

/**
 * Analyst console: queue labels and filters (pure functions) and the
 * service against the real database and service desk.
 */

const RAFAEL_VIEW = { id: RAFAEL.employeeId, group: RAFAEL.supportGroup };
const JULIANA_VIEW = { id: JULIANA.employeeId, group: JULIANA.supportGroup };

const item = (over: Partial<QueueItem> = {}): QueueItem => ({
  id: 'c_1',
  employee: { id: 'emp-ana', name: 'Ana Souza', email: 'ana.souza@example.com', department: 'Finance' },
  status: 'agent',
  assignedAnalystId: null,
  assignedAnalystName: null,
  handoff: null,
  closedBy: null,
  closedAt: null,
  lastMessageAt: NOW.toISOString(),
  preview: 'oi',
  employeeMessageCount: 1,
  messageLimit: 30,
  createdAt: NOW.toISOString(),
  ...over,
});

const handoff = (over: Partial<NonNullable<QueueItem['handoff']>> = {}): NonNullable<QueueItem['handoff']> => ({
  reason: 'employee_request',
  group: 'N1',
  confidence: null,
  at: NOW.toISOString(),
  dueAt: new Date(NOW.getTime() + 2 * 3600_000).toISOString(),
  ticketId: null,
  summary: 'Summary',
  ...over,
});

describe('queue: status labels', () => {
  it('transferred, agent asked for help with the confidence, critical case', () => {
    expect(queueBadge(item({ status: 'waiting_analyst', handoff: handoff() }), RAFAEL_VIEW).label).toBe('Transferred');
    expect(
      queueBadge(
        item({ status: 'waiting_analyst', handoff: handoff({ reason: 'low_confidence', confidence: 0.41 }) }),
        RAFAEL_VIEW,
      ),
    ).toEqual({ label: 'Agent asked for help · confidence 41%', tone: 'warning' });
    expect(
      queueBadge(item({ status: 'waiting_analyst', handoff: handoff({ reason: 'critical' }) }), RAFAEL_VIEW).tone,
    ).toBe('danger');
    expect(
      queueBadge(item({ status: 'waiting_analyst', handoff: handoff({ reason: 'security' }) }), RAFAEL_VIEW),
    ).toEqual({ label: 'Transferred · security incident', tone: 'danger' });
  });

  it('with you / with another analyst, with the agent and closed', () => {
    const withRafael = item({
      status: 'with_analyst',
      assignedAnalystId: 'ana-rafael',
      assignedAnalystName: 'Rafael Lima',
    });
    expect(queueBadge(withRafael, RAFAEL_VIEW).label).toBe('With you');
    expect(queueBadge(withRafael, JULIANA_VIEW).label).toBe('With Rafael Lima');
    expect(queueBadge(item(), RAFAEL_VIEW).label).toBe('With agent');
    expect(queueBadge(item({ status: 'closed', closedBy: 'employee' }), RAFAEL_VIEW).label).toBe('Solved by the agent');
    expect(
      queueBadge(item({ status: 'closed', closedBy: 'analyst', assignedAnalystName: 'Juliana Costa' }), RAFAEL_VIEW)
        .label,
    ).toBe('Closed by Juliana Costa');
  });
});

describe('queue: filters, order and allowed actions', () => {
  const waitingN1 = item({ id: 'w1', status: 'waiting_analyst', handoff: handoff({ group: 'N1' }) });
  const waitingN2 = item({ id: 'w2', status: 'waiting_analyst', handoff: handoff({ group: 'N2' }) });
  const mine = item({
    id: 'm',
    status: 'with_analyst',
    assignedAnalystId: 'ana-rafael',
    assignedAnalystName: 'Rafael',
  });
  const agent = item({ id: 'a' });

  it('"For you" shows only the analyst\'s group; "Mine" only the ones they took', () => {
    const all = [waitingN1, waitingN2, mine, agent];
    expect(all.filter((i) => matchesFilter(i, 'for_you', RAFAEL_VIEW)).map((i) => i.id)).toEqual(['w2']);
    expect(all.filter((i) => matchesFilter(i, 'for_you', JULIANA_VIEW)).map((i) => i.id)).toEqual(['w1']);
    expect(all.filter((i) => matchesFilter(i, 'mine', RAFAEL_VIEW)).map((i) => i.id)).toEqual(['m']);
    expect(all.filter((i) => matchesFilter(i, 'with_agent', RAFAEL_VIEW)).map((i) => i.id)).toEqual(['a']);
    expect(all.filter((i) => matchesFilter(i, 'all', RAFAEL_VIEW))).toHaveLength(4);
  });

  it('critical and security first, then the shortest deadline; closed ones last', () => {
    const later = item({
      id: 'later',
      status: 'waiting_analyst',
      handoff: handoff({ dueAt: new Date(NOW.getTime() + 5 * 3600_000).toISOString() }),
    });
    const critical = item({ id: 'crit', status: 'waiting_analyst', handoff: handoff({ reason: 'critical' }) });
    const security = item({
      id: 'sec',
      status: 'waiting_analyst',
      handoff: handoff({ reason: 'security', dueAt: new Date(NOW.getTime() + 3 * 3600_000).toISOString() }),
    });
    const closed = item({ id: 'closed', status: 'closed', closedAt: NOW.toISOString() });
    const sorted = [closed, agent, later, security, mine, waitingN1, critical].sort(compareQueueItems).map((i) => i.id);
    expect(sorted).toEqual(['crit', 'sec', 'w1', 'later', 'm', 'a', 'closed']);
  });

  it('only the analyst who took it replies; with another analyst, there are no actions', () => {
    expect(allowedActions(waitingN2, RAFAEL_VIEW)).toEqual({ assume: true, return: true, close: true, reply: false });
    expect(allowedActions(mine, RAFAEL_VIEW)).toEqual({ assume: false, return: true, close: true, reply: true });
    expect(allowedActions(mine, JULIANA_VIEW)).toEqual({ assume: false, return: false, close: false, reply: false });
    expect(allowedActions(agent, RAFAEL_VIEW)).toMatchObject({ assume: true, return: false, reply: false });
  });
});

describe('ticket offered next to the reply', () => {
  const open = { id: 'INC-1', title: 'Slow laptop', status: 'in_progress' } as TicketSummary;
  const other = { id: 'INC-2', title: 'No VPN', status: 'awaiting_user' } as TicketSummary;
  const resolved = { id: 'INC-3', title: 'Old one', status: 'resolved' } as TicketSummary;
  const related = item({ status: 'with_analyst', handoff: handoff({ ticketId: 'INC-1' }) });
  const target = (c: QueueItem, tickets: TicketSummary[] | null, chosen?: string) =>
    replyTicket(c, replyTicketOptions(c, tickets, chosen), chosen);

  it('the ticket behind the handoff, unless the analyst chooses another one', () => {
    expect(target(related, [other, open])).toBe('INC-1');
    expect(target(related, [other, open], 'INC-2')).toBe('INC-2');
  });

  it('with no related ticket it never guesses, and a ticket that is not open does not count', () => {
    expect(target(item({ status: 'with_analyst', handoff: handoff() }), [open])).toBeNull();
    expect(replyTicketOptions(related, [open, resolved], undefined).map((o) => o.id)).toEqual(['INC-1']);
    expect(target(related, [resolved], 'INC-3')).toBeNull();
  });

  it('keeps the choice while the list is loading', () => {
    expect(target(related, null)).toBe('INC-1');
    expect(target(related, null, 'INC-2')).toBe('INC-2');
  });
});

describe('reminder that no reply is in a ticket', () => {
  const mine = { id: 'm1', role: 'analyst', authorName: 'Juliana Costa' } as const;
  const other = { id: 'm2', role: 'analyst', authorName: 'Rafael Lima' } as const;
  const left = (messages: Parameters<typeof leftNothingInTicket>[0], saved = {}, open = 1) =>
    leftNothingInTicket(messages, saved, 'Juliana Costa', open);

  it('only for whoever answered, with an open ticket and nothing saved', () => {
    expect(left([mine, other])).toBe(true);
    expect(left([mine], {}, 0)).toBe(false);
    expect(left([other])).toBe(false);
    expect(left([mine, { ...mine, id: 'm3' }], { m3: 'INC-1' })).toBe(false);
  });
});

describe('ConsoleService', () => {
  class Responder implements AgentResponder {
    readonly name = 'fake';
    next: AgentReply = { messages: [{ text: 'ok', trace: { engine: 'fake', steps: [] } }] };
    async respond(): Promise<AgentReply> {
      return this.next;
    }
  }

  let responder: Responder;
  let consoleService: ConsoleService;
  let conversations: ConversationService;
  let repo: Awaited<ReturnType<typeof createConversationRepo>>;
  let desk: TicketDesk;

  beforeEach(async () => {
    repo = await createConversationRepo();
    const sd = await createServiceDesk({ appDb: databaseOf(repo) });
    desk = sd.client;
    responder = new Responder();
    conversations = new ConversationService({
      repo,
      responder,
      serviceDesk: sd.access,
      drafts: draftsFor(repo),
      clock: () => NOW,
      log: silentLogger,
    });
    consoleService = consoleWith(desk);
  });

  const consoleWith = (serviceDesk: TicketDesk) =>
    new ConsoleService({ repo, conversations, serviceDesk, clock: () => NOW, log: silentLogger });

  const transferAna = async () => {
    responder.next = {
      messages: [{ text: 'I called an analyst.', trace: { engine: 'fake', steps: [] } }],
      handoff: {
        reason: 'low_confidence',
        group: 'N1',
        confidence: 0.41,
        summary: 'Ana reports slowness; the agent was not confident enough to decide.',
        ticketId: 'INC-20311',
      },
    };
    await conversations.sendEmployeeMessage(ANA, 'My laptop is acting weird');
    return (await conversations.getOrStart(ANA)).id;
  };

  it('the queue shows the handoff with reason, confidence, deadline and ticket; an empty conversation is left out', async () => {
    await conversations.getOrStart(ANA); // opened the screen and wrote nothing
    expect((await consoleService.queue()).items).toHaveLength(0);

    const id = await transferAna();
    const [entry] = (await consoleService.queue()).items;
    expect(entry).toMatchObject({
      id,
      status: 'waiting_analyst',
      employee: { name: 'Ana Souza', department: 'Finance' },
      handoff: { reason: 'low_confidence', group: 'N1', confidence: 0.41, ticketId: 'INC-20311' },
    });
    // 2 business hours from 10:00 on Tuesday.
    expect(entry!.handoff!.dueAt).toBe(new Date('2026-10-27T12:00:00-03:00').toISOString());
  });

  it('take, reply, hand back to the agent and close, with notices in the conversation', async () => {
    const id = await transferAna();

    const assumed = await consoleService.act(JULIANA, id, 'assume');
    expect(assumed.conversation).toMatchObject({ status: 'with_analyst', assignedAnalystName: 'Juliana Costa' });
    expect(assumed.messages.at(-1)?.text).toMatch(/Juliana Costa took over · agent paused/);

    await expect(consoleService.reply(RAFAEL, id, 'Hi')).rejects.toMatchObject({ code: 'not_assigned' });
    const { message } = await consoleService.reply(JULIANA, id, 'Hi, Ana! I will look into INC-20311.');
    expect(message).toMatchObject({ role: 'analyst', authorName: 'Juliana Costa' });

    const returned = await consoleService.act(JULIANA, id, 'return');
    expect(returned.conversation.status).toBe('agent');
    expect(returned.messages.at(-1)?.text).toMatch(/handed the conversation back to Service-desk assist/);

    const closed = await consoleService.act(RAFAEL, id, 'close');
    expect(closed.conversation).toMatchObject({
      status: 'closed',
      closedBy: 'analyst',
      assignedAnalystName: 'Rafael Lima',
    });
    expect(queueBadge(closed.conversation, RAFAEL_VIEW).label).toBe('Closed by Rafael Lima');
  });

  it('two analysts: the second one to take it gets an error and nothing changes', async () => {
    const id = await transferAna();
    await consoleService.act(RAFAEL, id, 'assume');
    await expect(consoleService.act(JULIANA, id, 'assume')).rejects.toMatchObject({ code: 'not_assigned' });
    expect((await consoleService.snapshot(id)).conversation.assignedAnalystId).toBe(RAFAEL.employeeId);
  });

  it("side panel: the analyst sees the employee's tickets, open first", async () => {
    const id = await transferAna();
    const { tickets } = await consoleService.tickets(RAFAEL, id);
    const ids = tickets.map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining(['INC-20311', 'INC-20298', 'REQ-10442']));
    expect(tickets.find((t) => t.id === 'INC-20311')?.overdue).toBe(true);
    const firstClosed = tickets.findIndex((t) => t.status === 'resolved' || t.status === 'closed');
    if (firstClosed >= 0) {
      expect(tickets.slice(firstClosed).every((t) => t.status === 'resolved' || t.status === 'closed')).toBe(true);
    }
  });

  const ticketEvents = (ticketId: string) => desk.forActor(RAFAEL.employeeId).getTicketEvents(ticketId);

  it('only a reply that the analyst saves as an update reaches the ticket and restarts its deadline', async () => {
    const id = await transferAna();
    await consoleService.act(JULIANA, id, 'assume');
    const sla = async () => (await desk.forActor(ANA.employeeId).getTicket('INC-20311')).sla;
    const before = await ticketEvents('INC-20311');

    // Said only in the chat: the ticket is as late as it was.
    for (const text of ['One moment, please.', 'I am looking into it, and I will replace the battery today.']) {
      expect((await consoleService.reply(JULIANA, id, text)).ticketWarning).toBeNull();
    }
    expect(await ticketEvents('INC-20311')).toEqual(before);
    expect((await sla()).overdue).toBe(true);

    const { ticketWarning } = await consoleService.reply(JULIANA, id, 'I will replace the battery today.', 'INC-20311');
    expect(ticketWarning).toBeNull();
    expect((await ticketEvents('INC-20311')).at(-1)).toMatchObject({
      kind: 'comment',
      body: 'I will replace the battery today.',
      actorType: 'analyst',
      actorId: JULIANA.employeeId,
    });
    expect((await sla()).overdue).toBe(false);
    expect(await ticketEvents('INC-20311')).toHaveLength(before.length + 1);
  });

  it('a reply that cannot be saved to the ticket still reaches the employee, with a warning', async () => {
    const id = await transferAna();
    await consoleService.act(JULIANA, id, 'assume');
    const texts = async () => (await repo.listMessages(id)).filter((m) => m.role === 'analyst').map((m) => m.text);

    const down = consoleWith((await createServiceDesk({ down: true })).client);
    const offline = await down.reply(JULIANA, id, 'First answer.', 'INC-20311');
    expect(offline.ticketWarning).toMatch(/may not be in INC-20311, because the ticket system did not answer/);

    // INC-20330 is Bruno's: the analyst could open it, but it has nothing to do with this conversation.
    const wrong = await consoleService.reply(JULIANA, id, 'Second answer.', 'INC-20330');
    expect(wrong.ticketWarning).toMatch(/was not saved to INC-20330/);
    expect((await ticketEvents('INC-20330')).map((e) => e.body)).not.toContain('Second answer.');
    expect(await texts()).toEqual(['First answer.', 'Second answer.']);
  });

  it('a reply left only in the chat can be saved to a ticket later, once, even after closing', async () => {
    const id = await transferAna();
    await consoleService.act(JULIANA, id, 'assume');
    const before = await ticketEvents('INC-20311');
    const { message, savedTo } = await consoleService.reply(JULIANA, id, 'I replaced the battery.');
    expect(savedTo).toBeNull();
    const other = await consoleService.reply(JULIANA, id, 'One moment.', 'INC-20298');
    expect(other.savedTo).toBe('INC-20298');

    const { savedReplies } = await consoleService.act(JULIANA, id, 'close');
    expect(savedReplies).toEqual({ [other.message.id]: 'INC-20298' });

    const save = () => consoleService.saveReply(JULIANA, id, message.id, 'INC-20311');
    await Promise.all([save(), save()]);
    // Already in a ticket: choosing another one does not copy it there.
    expect(await consoleService.saveReply(JULIANA, id, message.id, 'INC-20298')).toEqual({ ticketId: 'INC-20311' });

    const events = await ticketEvents('INC-20311');
    expect(events).toHaveLength(before.length + 1);
    expect(events.at(-1)).toMatchObject({ body: 'I replaced the battery.', actorId: JULIANA.employeeId });
    expect((await desk.forActor(ANA.employeeId).getTicket('INC-20311')).sla.overdue).toBe(false);
    expect((await consoleService.snapshot(id)).savedReplies).toEqual({
      [message.id]: 'INC-20311',
      [other.message.id]: 'INC-20298',
    });
  });

  it('only their own replies, and only to a ticket of the employee', async () => {
    const id = await transferAna();
    await consoleService.act(JULIANA, id, 'assume');
    const { message } = await consoleService.reply(JULIANA, id, 'I replaced the battery.');
    const notFound = { code: 'not_found', status: 404 };
    await expect(consoleService.saveReply(RAFAEL, id, message.id, 'INC-20311')).rejects.toMatchObject(notFound);
    // What Ana wrote is not a reply, and INC-20330 is Bruno's.
    const [fromAna] = await repo.listMessages(id);
    await expect(consoleService.saveReply(JULIANA, id, fromAna!.id, 'INC-20311')).rejects.toMatchObject(notFound);
    await expect(consoleService.saveReply(JULIANA, id, message.id, 'INC-20330')).rejects.toMatchObject(notFound);
    expect((await consoleService.snapshot(id)).savedReplies).toEqual({});
  });

  it('a reply that did not get to the ticket because the system was down can be saved again', async () => {
    const id = await transferAna();
    await consoleService.act(JULIANA, id, 'assume');
    const before = await ticketEvents('INC-20311');
    const down = consoleWith((await createServiceDesk({ down: true, appDb: databaseOf(repo) })).client);
    const { message, savedTo } = await down.reply(JULIANA, id, 'I replaced the battery.', 'INC-20311');
    expect(savedTo).toBeNull();
    expect((await consoleService.snapshot(id)).savedReplies).toEqual({});

    await consoleService.saveReply(JULIANA, id, message.id, 'INC-20311');
    expect(await ticketEvents('INC-20311')).toHaveLength(before.length + 1);
    expect((await consoleService.snapshot(id)).savedReplies).toEqual({ [message.id]: 'INC-20311' });
  });

  it('resolves a ticket once, with the note in the history and a notice to the employee', async () => {
    const id = await transferAna();
    const input = { note: 'Replaced the battery', requestId: '1' };
    await expect(consoleService.resolveTicket(JULIANA, id, 'INC-20311', input)).rejects.toMatchObject({
      code: 'not_assigned',
    });
    await consoleService.act(JULIANA, id, 'assume');
    await expect(consoleService.resolveTicket(RAFAEL, id, 'INC-20311', input)).rejects.toMatchObject({
      code: 'not_assigned',
    });

    const { conversation, messages } = await consoleService.resolveTicket(JULIANA, id, 'INC-20311', input);
    expect(conversation.status).toBe('with_analyst');
    expect(messages.at(-1)).toMatchObject({
      role: 'system',
      text: 'Juliana Costa marked INC-20311 as resolved · 10:00. How it was solved: Replaced the battery. If the problem comes back, tell us within 7 days to reopen it.',
    });
    expect((await ticketEvents('INC-20311')).at(-1)).toMatchObject({
      kind: 'status_changed',
      body: 'Replaced the battery',
      actorId: JULIANA.employeeId,
    });

    // The answer got lost and the browser sent the same request again: one resolution, one notice.
    const again = await consoleService.resolveTicket(JULIANA, id, 'INC-20311', input);
    expect(again.messages).toEqual(messages);

    const { tickets, canResolve } = await consoleService.tickets(JULIANA, id);
    expect(canResolve).toBe(true);
    expect(tickets.find((t) => t.id === 'INC-20311')?.status).toBe('resolved');

    await expect(consoleService.resolveTicket(JULIANA, id, 'INC-20311', { requestId: '2' })).rejects.toMatchObject({
      code: 'conflict',
      status: 409,
      message: 'Ticket INC-20311 is already resolved.',
    });
    await expect(consoleService.resolveTicket(JULIANA, id, 'INC-20330', { requestId: '3' })).rejects.toMatchObject({
      code: 'not_found',
      status: 404,
    });
  });

  it('the same resolution sent twice at the same time shows one notice', async () => {
    const id = await transferAna();
    await consoleService.act(JULIANA, id, 'assume');
    const resolve = () => consoleService.resolveTicket(JULIANA, id, 'INC-20311', { requestId: '1' });
    await Promise.all([resolve(), resolve()]);
    const notices = (await repo.listMessages(id)).filter((m) => m.text.includes('marked INC-20311 as resolved'));
    expect(notices).toHaveLength(1);
  });

  it('a ticket reopened in the same conversation can be resolved again', async () => {
    const id = await transferAna();
    await consoleService.act(JULIANA, id, 'assume');
    await consoleService.resolveTicket(JULIANA, id, 'INC-20311', { requestId: '1' });
    await desk.forActor(ANA.employeeId).reopenTicket('INC-20311', { reason: 'It is slow again.' }, 'reopen');
    const { messages } = await consoleService.resolveTicket(JULIANA, id, 'INC-20311', { requestId: '2' });
    expect(messages.filter((m) => m.text.includes('marked INC-20311 as resolved'))).toHaveLength(2);
    expect((await desk.forActor(ANA.employeeId).getTicket('INC-20311')).status).toBe('resolved');
  });

  it('when the ticket system is down, nothing is announced', async () => {
    const id = await transferAna();
    await consoleService.act(JULIANA, id, 'assume');
    const before = await repo.listMessages(id);
    const down = consoleWith((await createServiceDesk({ down: true })).client);
    await expect(down.resolveTicket(JULIANA, id, 'INC-20311', { requestId: '1' })).rejects.toMatchObject({
      kind: 'unavailable',
    });
    expect(await repo.listMessages(id)).toHaveLength(before.length);
  });

  it('nonexistent conversation: 404', async () => {
    await expect(consoleService.snapshot('c_does_not_exist')).rejects.toMatchObject({ code: 'not_found', status: 404 });
  });
});
