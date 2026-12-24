import { beforeEach, describe, expect, it } from 'vitest';
import type { ChatMessage } from '@/lib/chat';
import { BasicResponder } from '@/server/agent/basic-responder';
import { RoutedResponder } from '@/server/agent/routed-responder';
import type { AgentContext, AgentReply, AgentResponder } from '@/server/agent/types';
import type { ConversationRepository } from '@/server/conversations/repository';
import { ConversationService } from '@/server/conversations/service';
import type { NewDraft } from '@/server/drafts/repository';
import type { DraftService } from '@/server/drafts/service';
import { ANA, createConversationRepo, createServiceDesk, draftsFor, JULIANA, NOW, RAFAEL } from './helpers';

/**
 * Where the conversation, the draft and the analyst meet: casual sentences that must not
 * write anything, and an analyst stepping in while something else is still running.
 */

const OK: AgentReply = { messages: [{ text: 'ok', trace: { engine: 'fake', steps: [] } }] };

/** Stands in for the AI; `during` runs while the reply is being generated. */
class FakeAi implements AgentResponder {
  readonly name = 'fake';
  calls = 0;
  during: (ctx: AgentContext) => Promise<AgentReply> = async () => OK;
  async respond(ctx: AgentContext): Promise<AgentReply> {
    this.calls++;
    return this.during(ctx);
  }
}

const draft = (priority: 'low' | 'critical'): NewDraft => ({
  kind: 'create',
  data: {
    type: 'INC',
    category: 'email',
    title: 'Email down for Finance',
    description: 'Nobody in Finance has been able to send or receive emails since 9:00.',
    priority,
    priorityReason: 'test',
    impact: 'team',
    dueAt: NOW.toISOString(),
    slaTarget: '1 hour',
  },
});

let repo: ConversationRepository;
let drafts: DraftService;
let sd: Awaited<ReturnType<typeof createServiceDesk>>;
let ai: FakeAi;
let service: ConversationService;

beforeEach(async () => {
  repo = await createConversationRepo();
  drafts = draftsFor(repo);
  sd = await createServiceDesk();
  ai = new FakeAi();
  service = new ConversationService({
    repo,
    responder: new RoutedResponder(new BasicResponder(sd.access), ai, sd.access.numbers),
    serviceDesk: sd.access,
    drafts,
    clock: () => NOW,
    log: () => {},
  });
});

const desk = () => sd.client.forActor(ANA.employeeId);
const roles = (messages: readonly ChatMessage[]) => messages.map((m) => m.role);

async function pendingDraft(priority: 'low' | 'critical' = 'low') {
  const conversation = await service.getOrStart(ANA);
  const { view } = await drafts.create(conversation.id, ANA.employeeId, draft(priority), NOW);
  return { conversation, draftId: view.id };
}
const draftStatus = async (id: string) => (await drafts.drafts.findById(id))?.view.status;

describe('confirming a draft by text', () => {
  it.each([
    "ok, that's all thanks",
    'great, thanks',
    'ok thanks',
    'ok, great',
    'ok, all good',
    'please',
    'great',
    'right',
    'thanks',
    'yes?',
    "ok, that's all for me",
    'yes, but change the title',
    'can you open it?',
  ])('"%s" does not create the ticket', async (text) => {
    const { draftId } = await pendingDraft();
    await service.sendEmployeeMessage(ANA, text);
    expect(await draftStatus(draftId)).toBe('pending');
    expect(ai.calls).toBe(1);
  });

  it.each([
    'yes',
    'Ok',
    'Yes, go ahead',
    'yes, please',
    'yes, open it',
    'sure, thanks',
    'confirm',
    'please open the ticket',
    'go ahead',
    'yes, that is correct',
    'ok, you can send it',
    'looks good, create it',
    'perfect, go ahead',
  ])('"%s" creates it', async (text) => {
    const { draftId } = await pendingDraft();
    await service.sendEmployeeMessage(ANA, text);
    expect(await draftStatus(draftId)).toBe('confirmed');
    expect(ai.calls).toBe(0);
  });
});

describe('a question that starts with the ticket number', () => {
  it.each(['INC-20311: is there any news about this?', 'INC-20311 - when will this be fixed'])(
    '"%s" goes to the AI and is not saved as a comment',
    async (text) => {
      const before = await desk().getTicketEvents('INC-20311');
      await service.sendEmployeeMessage(ANA, text);
      expect(await desk().getTicketEvents('INC-20311')).toHaveLength(before.length);
      expect(ai.calls).toBe(1);
    },
  );
});

describe('confirming a critical draft while the team has the conversation', () => {
  it('with an analyst: creates it, sends the ticket to N2 and the analyst keeps the conversation', async () => {
    const { conversation, draftId } = await pendingDraft('critical');
    await service.assume(JULIANA, conversation.id);

    const result = await service.confirmDraft(ANA, draftId);
    expect(result.conversation).toMatchObject({ status: 'with_analyst', assignedAnalystName: JULIANA.name });
    expect(result.messages.at(-1)).toMatchObject({ role: 'system' });
    expect(result.messages.at(-1)?.text).toMatch(/INC-20517 is critical.*N2 support/);
    expect(await desk().getTicket('INC-20517')).toMatchObject({ priority: 'critical', assignedGroup: 'N2' });
  });

  it('waiting in the N1 queue: the conversation moves to N2 as critical and keeps the first summary', async () => {
    const { conversation, draftId } = await pendingDraft('critical');
    await service.handoff(conversation, {
      reason: 'employee_request',
      group: 'N1',
      summary: 'Ana asked for a person.',
    });

    const result = await service.confirmDraft(ANA, draftId);
    expect(result.conversation.status).toBe('waiting_analyst');
    const stored = await service.getOrStart(ANA);
    expect(stored).toMatchObject({ handoffReason: 'critical', handoffGroup: 'N2', handoffTicketId: 'INC-20517' });
    expect(stored.handoffSummary).toMatch(/Critical ticket INC-20517.*Ana asked for a person\./s);
    expect((await desk().getTicket('INC-20517')).assignedGroup).toBe('N2');
  });
});

describe('an analyst takes over while the AI is still replying', () => {
  it('the reply is not published', async () => {
    ai.during = async (ctx) => {
      await service.assume(RAFAEL, ctx.conversation.id);
      return OK;
    };
    const { conversation, messages } = await service.sendEmployeeMessage(ANA, 'My VPN will not connect');
    expect(conversation.status).toBe('with_analyst');
    expect(roles(messages)).toEqual(['employee']);
    expect(roles((await service.snapshotFor(ANA)).messages)).toEqual(['employee', 'system']);
  });

  it('a reply that asks for an analyst does not become an error', async () => {
    ai.during = async (ctx) => {
      await service.assume(RAFAEL, ctx.conversation.id);
      return { ...OK, handoff: { reason: 'low_confidence', group: 'N1', summary: 'Not sure what to do.' } };
    };
    const { conversation } = await service.sendEmployeeMessage(ANA, 'My VPN will not connect');
    expect(conversation).toMatchObject({ status: 'with_analyst', assignedAnalystName: RAFAEL.name });
  });

  it('the draft nobody saw is undone and the previous one is valid again', async () => {
    const { draftId: previous } = await pendingDraft();
    let unseen = '';
    ai.during = async (ctx) => {
      const { view } = await drafts.create(ctx.conversation.id, ANA.employeeId, draft('low'), NOW);
      unseen = view.id;
      await service.assume(RAFAEL, ctx.conversation.id);
      return { messages: [{ ...OK.messages[0]!, blocks: [{ type: 'ticket_draft', draft: view }] }] };
    };
    await service.sendEmployeeMessage(ANA, 'I want to change the draft: only me');
    expect(await draftStatus(unseen)).toBe('cancelled');
    expect(await draftStatus(previous)).toBe('pending');
  });

  it('the repository refuses an agent message once the conversation left the agent', async () => {
    const { id } = await service.getOrStart(ANA);
    await service.assume(RAFAEL, id);
    const message = { role: 'agent', authorId: null, authorName: 'a', text: 'late' } as const;
    expect(await repo.appendAgentReply(id, message, NOW)).toBeNull();
    expect((await repo.findById(id))?.lastMessagePreview).toBeNull();
  });
});
