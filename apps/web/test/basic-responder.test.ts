import { describe, expect, it } from 'vitest';
import type { ChatMessage, DraftView } from '@/lib/chat';
import { BasicResponder } from '@/server/agent/basic-responder';
import type { AgentContext } from '@/server/agent/types';
import type { Conversation } from '@/server/conversations/repository';
import { ANA, createConversationRepo, createServiceDesk, draftsFor, NOW } from './helpers';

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
  const repo = await createConversationRepo();
  const conversation = await repo.createIfNoneActive({ id: ANA.employeeId, ...ANA }, NOW);
  const basic = new BasicResponder(sd.access, draftsFor(repo));
  return { r: { respond: (c: AgentContext) => basic.respond({ ...c, conversation }) }, sd };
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

  it('prepares the information written in the "number: information" format, without saving it', async () => {
    const { r, sd } = await responder();
    const events = () => sd.client.forActor('emp-ana').getTicketEvents('INC-20311');
    const before = await events();
    const m = (await r.respond(ctx('INC-20311: now it also freezes when I open Excel'))).messages[0]!;
    expect(m.blocks?.[0]).toMatchObject({
      type: 'ticket_draft',
      draft: {
        kind: 'comment',
        status: 'pending',
        data: { ticketId: 'INC-20311', text: 'now it also freezes when I open Excel' },
      },
    });
    expect(await events()).toHaveLength(before.length);
  });

  it('does not prepare information for a closed ticket or for one of someone else', async () => {
    const { r, sd } = await responder();
    const closed = (await sd.client.forActor('emp-ana').listTickets({ status: 'closed' }))[0]!;
    const m = (await r.respond(ctx(`${closed.id}: it stopped working once more`))).messages[0]!;
    expect(m.text).toMatch(/cannot add information/);
    const other = (await r.respond(ctx('INC-20330: it stopped working once more'))).messages[0]!;
    expect(other.text).toMatch(/could not find/);
    expect(JSON.stringify([m.blocks, other.blocks])).not.toContain('ticket_draft');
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
    'Solved!',
    'Thanks!',
    'No, thanks',
  ])('"%s" wraps up', async (text) => {
    const { r } = await responder();
    expect((await r.respond(ctx(text))).messages[0]!.trace.intent).toBe('wrap_up');
  });

  it.each([
    'My printer is fixed, thank you',
    'The printer I got fixed last week is jamming',
    'My colleague laptop is working now, mine is dead',
    'I thought it was fixed',
    'It was solved on Monday and today it broke',
  ])('"%s" asks whether it is solved instead of guessing', async (text) => {
    const { r } = await responder();
    const m = (await r.respond(ctx(text))).messages[0]!;
    expect(m.trace.intent).toBe('confirm_solved');
    expect(m.blocks?.[0]).toMatchObject({ type: 'quick_replies' });
  });

  it.each([
    'Talk to an analyst',
    'I want to speak to a real person',
    'analyst please',
    'Can you call an analyst?',
    'I need a human',
    'Is there a human I can chat with',
    'My laptop does not work, I need a human',
    'can I have an analyst',
    'Could we please get a human analyst?',
    'I need help from a real person',
    "I'd like an analyst, please",
    'I need a human being',
    'I need a human my laptop is broken',
    'I need an analyst to look at my laptop',
    'Can an analyst help me?',
    'Is there someone I can talk to?',
    'No, call an analyst',
    'please have an analyst call me',
    'Can someone contact me, please?',
    'Could you get an analyst to look at it?',
    'escalate this please',
    'My VPN fails and I want to escalate this',
    'I want my ticket escalated to N2',
    'This needs to be escalated',
  ])('"%s" calls an analyst', async (text) => {
    const { r } = await responder();
    expect((await r.respond(ctx(text))).handoff).toMatchObject({ reason: 'employee_request' });
  });

  it.each([
    'I am a business analyst and my laptop will not turn on',
    'The human resources site does not open',
    'I do not want to talk to an analyst',
    "Please don't call an analyst",
    'I need the human resources portal, it is down',
    'I need the human resources portal it is down',
    'Can I talk to the human resources department here?',
    'I need the analyst role in Power BI',
    "I need the analyst's phone number",
    'I need a person record in SAP',
    'I need a new agent for the antivirus',
    "Please don't have an analyst call me",
    'Someone called me asking for my password',
    'I have an analyst meeting at 3',
    "Don't escalate this",
    'There is no need to escalate this',
    'My manager escalated this yesterday',
    'Please escalate my privileges on the server',
    'The escalator is stuck',
  ])('"%s" does not', async (text) => {
    const { r } = await responder();
    expect((await r.respond(ctx(text))).handoff).toBeUndefined();
  });

  it.each([
    'I clicked a link in a strange email and typed my network password there.',
    'I opened a suspicious attachment',
    'I think I typed my password into a fake page',
    'My work laptop was stolen last night.',
    'Someone stole my phone',
    'I lost my company laptop on the bus',
    'I lost my laptop',
    'My account was hacked!',
    'My laptop has a virus',
    'All my files are encrypted and they are asking for ransom',
    'We found ransomware on the server',
    'I gave my password to someone on the phone',
    'Someone logged into my account',
    'I left my laptop in a taxi',
  ])('"%s" is a possible security incident: goes straight to N2, with advice', async (text) => {
    const { r } = await responder();
    const reply = await r.respond(ctx(text));
    expect(reply.handoff).toMatchObject({ reason: 'security', group: 'N2' });
    expect(reply.handoff?.summary).toContain(text);
    expect(reply.messages[0]!.text).toMatch(/disconnect it from the network/);
  });

  it.each([
    'I received a suspicious email, what should I do?',
    'I have not opened the suspicious email',
    "I didn't click the phishing link",
    'I opened Excel and got a strange message',
    'I opened the portal and a weird page shows up',
    'I lost my laptop charger',
    'I lost the computer password',
    'I lost access to my laptop',
    'I lost my connection',
    'My phone was not stolen after all',
    'I left my laptop at home today',
    'My colleague has access to my computer',
    'How do I run a virus scan?',
    'I need the antivirus to detect malware',
    'I am home, I caught a virus',
    'The network is down',
    'What happens if I click a phishing link?',
    'I shared my login screen with a new person',
  ])('"%s" is not a security incident', async (text) => {
    const { r } = await responder();
    expect((await r.respond(ctx(text))).handoff).toBeUndefined();
  });

  it('escalating a numbered ticket takes that ticket to the analyst', async () => {
    const { r } = await responder();
    const { handoff } = await r.respond(ctx('Can you escalate INC-20311?'));
    expect(handoff).toMatchObject({ reason: 'overdue', group: 'N2', ticketId: 'INC-20311' });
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
