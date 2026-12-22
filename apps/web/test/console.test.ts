import { beforeEach, describe, expect, it } from 'vitest';
import { allowedActions, compareQueueItems, matchesFilter, queueBadge, type QueueItem } from '@/lib/console';
import type { AgentReply, AgentResponder } from '@/server/agent/types';
import { ConsoleService } from '@/server/console/service';
import { ConversationService } from '@/server/conversations/service';
import { ANA, createConversationRepo, createServiceDesk, draftsFor, JULIANA, NOW, RAFAEL } from './helpers';

/**
 * Analyst console (Screens 4 and 5): queue labels and filters (pure functions) and the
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

describe('queue: status labels (as in the prototype)', () => {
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

  it('critical first, then the shortest deadline; closed ones last', () => {
    const later = item({
      id: 'later',
      status: 'waiting_analyst',
      handoff: handoff({ dueAt: new Date(NOW.getTime() + 5 * 3600_000).toISOString() }),
    });
    const critical = item({ id: 'crit', status: 'waiting_analyst', handoff: handoff({ reason: 'critical' }) });
    const closed = item({ id: 'closed', status: 'closed', closedAt: NOW.toISOString() });
    const sorted = [closed, agent, later, mine, waitingN1, critical].sort(compareQueueItems).map((i) => i.id);
    expect(sorted).toEqual(['crit', 'w1', 'later', 'm', 'a', 'closed']);
  });

  it('only the analyst who took it replies; with another analyst, there are no actions', () => {
    expect(allowedActions(waitingN2, RAFAEL_VIEW)).toEqual({ assume: true, return: true, close: true, reply: false });
    expect(allowedActions(mine, RAFAEL_VIEW)).toEqual({ assume: false, return: true, close: true, reply: true });
    expect(allowedActions(mine, JULIANA_VIEW)).toEqual({ assume: false, return: false, close: false, reply: false });
    expect(allowedActions(agent, RAFAEL_VIEW)).toMatchObject({ assume: true, return: false, reply: false });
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

  beforeEach(async () => {
    const repo = await createConversationRepo();
    const sd = await createServiceDesk();
    responder = new Responder();
    conversations = new ConversationService({
      repo,
      responder,
      serviceDesk: sd.access,
      drafts: draftsFor(repo),
      clock: () => NOW,
      log: () => {},
    });
    consoleService = new ConsoleService({ repo, conversations, serviceDesk: sd.client, clock: () => NOW });
  });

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
    const reply = await consoleService.reply(JULIANA, id, 'Hi, Ana! I will look into INC-20311.');
    expect(reply).toMatchObject({ role: 'analyst', authorName: 'Juliana Costa' });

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

  it('nonexistent conversation: 404', async () => {
    await expect(consoleService.snapshot('c_does_not_exist')).rejects.toMatchObject({ code: 'not_found', status: 404 });
  });
});
