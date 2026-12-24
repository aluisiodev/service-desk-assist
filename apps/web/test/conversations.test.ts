import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentContext, AgentReply, AgentResponder } from '@/server/agent/types';
import type { ConversationRepository } from '@/server/conversations/repository';
import { ConversationService } from '@/server/conversations/service';
import { resetAppDatabase } from '@/server/db/open';
import { ANA, createConversationRepo, createServiceDesk, databaseOf, draftsFor, JULIANA, NOW, RAFAEL } from './helpers';
import { silentLogger } from '@/server/log';

/** Test responder: returns whatever we set and records the calls. */
class FakeResponder implements AgentResponder {
  readonly name = 'fake';
  calls: AgentContext[] = [];
  next: AgentReply | Error = { messages: [{ text: 'ok', trace: { engine: 'fake', steps: [] } }] };
  async respond(ctx: AgentContext): Promise<AgentReply> {
    this.calls.push(ctx);
    if (this.next instanceof Error) throw this.next;
    return this.next;
  }
}

let repo: ConversationRepository;
let responder: FakeResponder;
let service: ConversationService;

beforeEach(async () => {
  repo = await createConversationRepo();
  responder = new FakeResponder();
  const sd = await createServiceDesk();
  service = new ConversationService({
    repo,
    responder,
    serviceDesk: sd.access,
    drafts: draftsFor(repo),
    clock: () => NOW,
    log: silentLogger,
  });
});

describe('employee conversation', () => {
  it('creates the conversation on the first visit and resumes it later ("pick up where I left off")', async () => {
    const first = await service.getOrStart(ANA);
    await service.sendEmployeeMessage(ANA, 'hi');
    const again = await service.getOrStart(ANA);
    expect(again.id).toBe(first.id);
    const snap = await service.snapshotFor(ANA);
    expect(snap.messages.map((m) => m.role)).toEqual(['employee', 'agent']);
  });

  it('db:reset empties the app database and leaves it ready to use', async () => {
    const before = await service.getOrStart(ANA);
    await service.sendEmployeeMessage(ANA, 'hi');
    await resetAppDatabase(databaseOf(repo));
    const after = await service.snapshotFor(ANA);
    expect(after.conversation.id).not.toBe(before.id);
    expect(after.messages).toEqual([]);
  });

  it("stores the message, calls the agent and counts only the employee's messages", async () => {
    const { conversation, messages } = await service.sendEmployeeMessage(ANA, "My VPN won't connect");
    expect(messages.map((m) => m.role)).toEqual(['employee', 'agent']);
    expect(conversation.employeeMessageCount).toBe(1);
    expect(responder.calls[0]?.history.at(-1)?.text).toBe("My VPN won't connect");
  });

  it('an agent failure becomes an honest reply with the analyst option (the chat does not break)', async () => {
    responder.next = new Error('provider down');
    const { messages } = await service.sendEmployeeMessage(ANA, 'hi');
    const reply = messages.at(-1)!;
    expect(reply.role).toBe('agent');
    expect(reply.trace?.steps[0]?.status).toBe('error');
    expect(reply.blocks[0]).toMatchObject({ type: 'quick_replies' });
  });

  it('30-message limit with the assistant: warns, then calls an analyst (without blocking the chat)', async () => {
    for (let i = 0; i < 30; i++) await service.sendEmployeeMessage(ANA, `message ${i}`);
    const conv = await service.getOrStart(ANA);
    expect(conv.employeeMessageCount).toBe(30);
    const last = (await service.snapshotFor(ANA)).messages.at(-1);
    expect(last).toMatchObject({ role: 'system' });
    expect(last?.text).toMatch(/next message goes to an analyst/);

    responder.calls = [];
    const over = await service.sendEmployeeMessage(ANA, 'one more');
    expect(responder.calls).toHaveLength(0); // no AI used
    expect(over.conversation).toMatchObject({ status: 'waiting_analyst', handoffReason: 'message_limit' });
    expect(over.messages.map((m) => m.role)).toEqual(['employee', 'system', 'system']);

    const snap = await service.startNew(ANA);
    expect(snap.conversation.employeeMessageCount).toBe(0);
  });

  it('messages to the analyst do not count toward the limit', async () => {
    const conv = await service.getOrStart(ANA);
    await service.assume(RAFAEL, conv.id);
    for (let i = 0; i < 35; i++) await service.sendEmployeeMessage(ANA, `to the analyst ${i}`);
    const after = await service.getOrStart(ANA);
    expect(after).toMatchObject({ status: 'with_analyst', employeeMessageCount: 0 });
  });
});

describe('handoff and support by the analyst', () => {
  const handoffReply: AgentReply = {
    messages: [{ text: 'I passed this on to N2 support.', trace: { engine: 'fake', steps: [] } }],
    handoff: {
      reason: 'overdue',
      group: 'N2',
      summary: 'INC-20311 overdue; Ana asked for an analyst.',
      ticketId: 'INC-20311',
      confidence: 0.9,
    },
  };

  it('hands off, posts a notice in the conversation and silences the agent', async () => {
    responder.next = handoffReply;
    const { conversation, messages } = await service.sendEmployeeMessage(ANA, 'I want to talk to an analyst');
    expect(conversation.status).toBe('waiting_analyst');
    expect(messages.at(-1)).toMatchObject({ role: 'system' });
    expect(messages.at(-1)?.text).toMatch(/Transferred to N2 support/);

    const stored = await service.getOrStart(ANA);
    expect(stored).toMatchObject({ handoffReason: 'overdue', handoffGroup: 'N2', handoffTicketId: 'INC-20311' });

    responder.calls = [];
    const later = await service.sendEmployeeMessage(ANA, 'Anyone there?');
    expect(later.messages.map((m) => m.role)).toEqual(['employee']);
    expect(responder.calls).toHaveLength(0);
  });

  it('also transfers the ticket in the service desk', async () => {
    const sd = await createServiceDesk();
    service = new ConversationService({
      repo,
      responder,
      serviceDesk: sd.access,
      drafts: draftsFor(repo),
      clock: () => NOW,
      log: silentLogger,
    });
    responder.next = handoffReply;
    await service.sendEmployeeMessage(ANA, 'I want to talk to an analyst');
    const ticket = await sd.client.forActor('emp-ana').getTicket('INC-20311');
    expect(ticket.assignedGroup).toBe('N2');
  });

  it('the analyst takes it (agent paused), replies, and only they can hand it back or close it', async () => {
    responder.next = handoffReply;
    await service.sendEmployeeMessage(ANA, 'I want to talk to an analyst');
    const conv = await service.getOrStart(ANA);

    const taken = await service.assume(RAFAEL, conv.id);
    expect(taken).toMatchObject({
      status: 'with_analyst',
      assignedAnalystId: RAFAEL.employeeId,
      assignedAnalystName: 'Rafael Lima',
    });

    await expect(service.assume(JULIANA, conv.id)).rejects.toMatchObject({ code: 'not_assigned' });
    await expect(service.sendAnalystMessage(JULIANA, conv.id, 'oi')).rejects.toMatchObject({ code: 'not_assigned' });

    const reply = await service.sendAnalystMessage(RAFAEL, conv.id, 'Hi, Ana! This is Rafael.');
    expect(reply).toMatchObject({ role: 'analyst', authorName: 'Rafael Lima' });

    const back = await service.returnToAgent(RAFAEL, conv.id);
    expect(back.status).toBe('agent');

    responder.next = { messages: [{ text: 'You are welcome!', trace: { engine: 'fake', steps: [] } }] };
    const { messages } = await service.sendEmployeeMessage(ANA, 'thank you');
    expect(messages.map((m) => m.role)).toEqual(['employee', 'agent']);
  });

  it("concurrency control: an outdated version does not overwrite someone else's change", async () => {
    const conv = await service.getOrStart(ANA);
    const updated = await repo.update(conv, { status: 'with_analyst', assignedAnalystId: 'x' }, NOW);
    expect(updated?.version).toBe(conv.version + 1);
    expect(await repo.update(conv, { status: 'closed' }, NOW)).toBeNull();
  });

  it('the analyst closes it; the employee gets a new conversation on the next visit', async () => {
    const conv = await service.getOrStart(ANA);
    await service.assume(RAFAEL, conv.id);
    const closed = await service.closeByAnalyst(RAFAEL, conv.id);
    expect(closed).toMatchObject({ status: 'closed', closedBy: 'analyst' });
    const next = await service.getOrStart(ANA);
    expect(next.id).not.toBe(conv.id);
  });

  it('the open chat follows the conversation until it is closed (and only if it belongs to the employee)', async () => {
    const conv = await service.getOrStart(ANA);
    await service.sendEmployeeMessage(ANA, 'hi');
    await service.assume(RAFAEL, conv.id);
    await service.closeByAnalyst(RAFAEL, conv.id);

    const followed = await service.snapshotFor(ANA, 0, conv.id);
    expect(followed.conversation).toMatchObject({ id: conv.id, status: 'closed' });
    expect(followed.messages.at(-1)?.text).toMatch(/Conversation closed by Rafael Lima/);

    const other = { ...ANA, employeeId: 'emp-bruno', name: 'Bruno Tavares', email: 'bruno.tavares@example.com' };
    const stranger = await service.snapshotFor(other, 0, conv.id);
    expect(stranger.conversation.id).not.toBe(conv.id);
    expect(stranger.messages).toHaveLength(0);
  });
});
