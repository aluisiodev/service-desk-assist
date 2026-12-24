import { describe, expect, it } from 'vitest';
import type { ChatMessage, DraftView } from '@/lib/chat';
import { BasicResponder } from '@/server/agent/basic-responder';
import type { AgentContext } from '@/server/agent/types';
import type { Conversation } from '@/server/conversations/repository';
import { ANA, createServiceDesk, NOW } from './helpers';

const conversation = { id: 'c_test', employeeId: ANA.employeeId, status: 'agent' } as Conversation;

function ctx(text: string, history: Partial<ChatMessage>[] = []): AgentContext {
  const msgs = [...history, { role: 'employee' as const, text }].map((m, i): ChatMessage => ({
    id: `m${i}`,
    seq: i + 1,
    role: 'employee',
    authorName: null,
    text: '',
    blocks: [],
    trace: null,
    createdAt: NOW.toISOString(),
    ...m,
  }));
  return { conversation, user: ANA, history: msgs, text, messageId: `m-${text.length}`, now: NOW };
}

async function responder(opts?: { down?: boolean }) {
  const sd = await createServiceDesk(opts);
  return { r: new BasicResponder(sd.access), sd };
}

describe('basic mode (no AI)', () => {
  it('lists the open tickets to choose from, with the action visible', async () => {
    const { r } = await responder();
    const reply = await r.respond(ctx('What is the status of my ticket?'));
    const m = reply.messages[0]!;
    expect(m.text).toMatch(/3 open tickets/);
    expect(m.blocks?.[0]).toMatchObject({ type: 'ticket_list', selectable: true });
    expect(m.trace.steps.map((s) => s.label)).toContain('checked your tickets');
  });

  it('shows the chosen ticket and offers an analyst when it is overdue', async () => {
    const { r } = await responder();
    const m = (await r.respond(ctx('INC-20311 · Laptop slow after the update'))).messages[0]!;
    expect(m.blocks?.[0]).toMatchObject({ type: 'ticket_card', ticket: { id: 'INC-20311', overdue: true } });
    expect(m.blocks?.[1]).toMatchObject({ type: 'quick_replies' });
    expect(m.trace.steps.map((s) => s.label)).toEqual(['checked INC-20311', 'calculated the deadline']);
  });

  it("does not show someone else's ticket", async () => {
    const { r } = await responder();
    const m = (await r.respond(ctx('E o INC-20330?'))).messages[0]!;
    expect(m.text).toMatch(/could not find/);
    expect(m.blocks ?? []).toEqual([]);
  });

  it('hands off with a summary and sends the overdue ticket to N2', async () => {
    const { r } = await responder();
    const reply = await r.respond(
      ctx('Talk to an analyst', [
        { role: 'agent', text: 'It is overdue', blocks: [] },
        { role: 'employee', text: 'INC-20311 · Laptop slow' },
      ]),
    );
    expect(reply.handoff).toMatchObject({ reason: 'overdue', group: 'N2', ticketId: 'INC-20311' });
    expect(reply.handoff?.summary).toMatch(/INC-20311/);
  });

  it('searches the help center', async () => {
    const { r } = await responder();
    const m = (await r.respond(ctx("My laptop won't connect to the VPN. It shows error 809."))).messages[0]!;
    expect(m.blocks?.[0]).toMatchObject({ type: 'article', id: 'kb-vpn-809' });
  });

  it('adds information to a ticket in the "number: information" format', async () => {
    const { r, sd } = await responder();
    const m = (await r.respond(ctx('INC-20311: now it also freezes when I open Excel'))).messages[0]!;
    expect(m.text).toMatch(/added the information/);
    const events = await sd.client.forActor('emp-ana').getTicketEvents('INC-20311');
    expect(events.at(-1)).toMatchObject({
      kind: 'comment',
      actorType: 'agent',
      body: 'now it also freezes when I open Excel',
    });
  });

  it.each([
    'My printer is still not fixed',
    'the problem is not solved',
    "It isn't fixed",
    'It worked yesterday but stopped again',
    'Can you get my printer fixed?',
    'Someone is working on my printer',
    'Thanks in advance, my printer is broken',
  ])('"%s" is not taken as solved', async (text) => {
    const { r } = await responder();
    const m = (await r.respond(ctx(text))).messages[0]!;
    expect(m.trace.intent).not.toBe('wrap_up');
    expect(JSON.stringify(m.blocks)).toContain('Talk to an analyst');
  });

  it.each([
    'That solved it, thanks',
    'It works now',
    'It is working again, thanks',
    'My printer is fixed, thank you',
    'Thanks!',
    'No, thanks',
  ])('"%s" wraps up', async (text) => {
    const { r } = await responder();
    expect((await r.respond(ctx(text))).messages[0]!.trace.intent).toBe('wrap_up');
  });

  it('thanks with a draft waiting: says that it was not sent yet', async () => {
    const { r } = await responder();
    const pendingDraft = { id: 'D-381', status: 'pending' } as DraftView;
    const m = (await r.respond({ ...ctx('great, thanks'), pendingDraft })).messages[0]!;
    expect(m.text).toMatch(/D-381 is still waiting/);
  });

  it('a question about a numbered ticket shows its status instead of saving a comment', async () => {
    const { r, sd } = await responder();
    const events = () => sd.client.forActor('emp-ana').getTicketEvents('INC-20311');
    const before = await events();
    const m = (await r.respond(ctx('INC-20311: is there any news about this?'))).messages[0]!;
    expect(m.trace.intent).toBe('check_ticket');
    expect(await events()).toHaveLength(before.length);
  });

  it('redirects non-IT topics', async () => {
    const { r } = await responder();
    const m = (await r.respond(ctx('When are meal vouchers paid?'))).messages[0]!;
    expect(m.trace.intent).toBe('out_of_scope');
  });

  it('with the ticket system down, explains it and records the attempts', async () => {
    const { r } = await responder({ down: true });
    const m = (await r.respond(ctx('What is the status of my ticket?'))).messages[0]!;
    expect(m.text).toMatch(/down right now/);
    expect(m.trace.steps.filter((s) => s.status === 'error').length).toBeGreaterThanOrEqual(3);
  });
});
