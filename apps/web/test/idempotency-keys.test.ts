import { describe, expect, it } from 'vitest';
import type { AgentResponder } from '@/server/agent/types';
import { ConversationService } from '@/server/conversations/service';
import { ANA, createConversationRepo, createServiceDesk, draftsFor, JULIANA, NOW } from './helpers';

/** The keys sent to the service desk identify one operation, not one that merely looks the same. */
const silent: AgentResponder = { name: 'test', respond: () => Promise.reject(new Error('not used here')) };

async function setup(sd: Awaited<ReturnType<typeof createServiceDesk>>) {
  const repo = await createConversationRepo();
  const drafts = draftsFor(repo);
  const service = new ConversationService({
    repo,
    responder: silent,
    serviceDesk: sd.access,
    drafts,
    clock: () => NOW,
  });
  return { service, drafts };
}

describe('idempotency keys', () => {
  it('transfers the same ticket again after it comes back to the agent (N1, back, N2)', async () => {
    const sd = await createServiceDesk();
    const { service } = await setup(sd);
    const group = async () => (await sd.client.forActor(ANA.employeeId).getTicket('INC-20311')).assignedGroup;
    const request = { summary: 'Laptop still slow after the update.', ticketId: 'INC-20311' };

    const start = await service.getOrStart(ANA);
    const first = await service.handoff(start, { ...request, reason: 'employee_request', group: 'N1' });
    expect(await group()).toBe('N1');
    await service.assume(JULIANA, first.conversation.id);
    const back = await service.returnToAgent(JULIANA, first.conversation.id);
    await service.handoff(back, { ...request, reason: 'overdue', group: 'N2' });
    expect(await group()).toBe('N2');
  });

  it('creates a new ticket even if the draft numbers restarted with an empty app database', async () => {
    const sd = await createServiceDesk();
    const open = async (title: string) => {
      const { service, drafts } = await setup(sd); // new app database, same service desk
      const conversation = await service.getOrStart(ANA);
      const draft = await drafts.create(
        conversation.id,
        ANA.employeeId,
        {
          kind: 'create',
          data: {
            type: 'REQ',
            category: 'software',
            title,
            description: `${title} for the monthly report.`,
            priority: 'low',
            priorityReason: 'Not urgent.',
            impact: 'individual',
            dueAt: NOW.toISOString(),
            slaTarget: '5 business days',
          },
        },
        NOW,
      );
      expect(draft.view.id).toBe('D-381');
      await service.confirmDraft(ANA, draft.view.id);
      return (await drafts.drafts.findById(draft.view.id))!.view.ticketId!;
    };
    const first = await open('Install Power BI');
    const second = await open('Buy a design license');
    expect(second).not.toBe(first);
    expect((await sd.client.forActor(ANA.employeeId).getTicket(second)).title).toBe('Buy a design license');
  });
});
