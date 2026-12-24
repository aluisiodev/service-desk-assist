import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentResponder, ServiceDeskAccess } from '@/server/agent/types';
import type { ConversationRepository } from '@/server/conversations/repository';
import { ConversationService } from '@/server/conversations/service';
import type { DraftService } from '@/server/drafts/service';
import type { ActorTicketDesk } from '@sda/ticket-desk';
import { ANA, createConversationRepo, createServiceDesk, databaseOf, draftsFor, NOW } from './helpers';
import { silentLogger } from '@/server/log';

/**
 * The process stops (deploy, crash) between the employee's Confirm and the reply. A step that
 * never returns stands in for the stop: nothing after it runs. A second service on the same
 * database is the app after it starts again.
 */

const MINUTE = 60_000;
const never = () => new Promise<never>(() => {});
const responder: AgentResponder = { name: 'fake', respond: never };

let repo: ConversationRepository;
let drafts: DraftService;
let sd: Awaited<ReturnType<typeof createServiceDesk>>;
let minutesLater = 0;

beforeEach(async () => {
  minutesLater = 0;
  repo = await createConversationRepo();
  drafts = draftsFor(repo);
  sd = await createServiceDesk({ appDb: databaseOf(repo) });
});

const app = (over: { repo?: ConversationRepository; serviceDesk?: ServiceDeskAccess } = {}) =>
  new ConversationService({
    repo,
    serviceDesk: sd.access,
    responder,
    drafts,
    clock: () => new Date(NOW.getTime() + minutesLater * MINUTE),
    log: silentLogger,
    ...over,
  });

/** The same ticket desk, with some operations replaced. */
const deskWith = (change: (actor: ActorTicketDesk) => Partial<ActorTicketDesk>): ServiceDeskAccess => ({
  ...sd.access,
  forActor: (id, options) => {
    const actor = sd.access.forActor(id, options);
    return { ...actor, ...change(actor) };
  },
});

/** The same repository, but the process stops when it would tell the employee. */
const repoThatStops = () =>
  new Proxy(repo, {
    get: (target, name) => {
      const value: unknown = Reflect.get(target, name);
      if (name === 'appendMessage') return never;
      return typeof value === 'function' ? (value.bind(target) as unknown) : value;
    },
  });

async function pendingDraft(priority: 'low' | 'critical' = 'low') {
  const conversation = await app().getOrStart(ANA);
  const { view } = await drafts.create(
    conversation.id,
    ANA.employeeId,
    {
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
    },
    NOW,
  );
  const card = await repo.appendMessage(
    conversation.id,
    {
      role: 'agent',
      authorId: null,
      authorName: 'a',
      text: 'Review it',
      blocks: [{ type: 'ticket_draft', draft: view }],
    },
    NOW,
  );
  await drafts.drafts.attachMessage(view.id, card.id);
  return { conversationId: conversation.id, draftId: view.id };
}

/** Confirms on an app that stops halfway, and waits until it got as far as it can. */
async function confirmAndStop(service: ConversationService, draftId: string) {
  void service.confirmDraft(ANA, draftId);
  await new Promise((resolve) => setTimeout(resolve, 150));
}

const tickets = async () =>
  (await sd.client.forActor(ANA.employeeId).listTickets({ status: 'all' })).filter(
    (t) => t.title === 'Email down for Finance',
  );
const card = async (conversationId: string) =>
  (await repo.listMessages(conversationId)).flatMap((m) => m.blocks).find((b) => b.type === 'ticket_draft')?.draft;
const announcements = async (conversationId: string) =>
  (await repo.listMessages(conversationId)).filter((m) => m.text.startsWith('Done: I opened'));

const stops: Record<string, () => ConversationService> = {
  'before the ticket is created': () => app({ serviceDesk: deskWith(() => ({ createTicket: never })) }),
  'after it is created, before the answer arrives': () =>
    app({
      serviceDesk: deskWith((actor) => ({ createTicket: (input, key) => actor.createTicket(input, key).then(never) })),
    }),
  'before the employee is told': () => app({ repo: repoThatStops() }),
};

describe.each(Object.keys(stops))('the process stops %s', (when) => {
  it('the app finishes the confirmation by itself: one ticket, one message', async () => {
    const { conversationId, draftId } = await pendingDraft();
    await confirmAndStop(stops[when]!(), draftId);

    // It may still be running: nobody touches it yet.
    minutesLater = 1;
    expect(await app().resumeConfirmations()).toBe(0);

    minutesLater = 4;
    const [first, second] = await Promise.all([app().resumeConfirmations(), app().resumeConfirmations()]);
    expect(first + second).toBe(1);
    expect(await app().resumeConfirmations()).toBe(0);

    const [ticket, ...others] = await tickets();
    expect(others).toEqual([]);
    expect(await announcements(conversationId)).toHaveLength(1);
    expect(await card(conversationId)).toMatchObject({ status: 'confirmed', ticketId: ticket!.id });
    expect((await drafts.drafts.findById(draftId))?.view).toMatchObject({ status: 'confirmed', ticketId: ticket!.id });
  });
});

describe('the employee presses Confirm again', () => {
  it('while it may still be running: asks to wait; later: finishes it', async () => {
    const { conversationId, draftId } = await pendingDraft();
    await confirmAndStop(stops['before the ticket is created']!(), draftId);
    await expect(app().confirmDraft(ANA, draftId)).rejects.toMatchObject({
      code: 'draft_not_pending',
      message: expect.stringContaining('is being saved') as string,
    });

    // Even days later, when the app no longer does it by itself.
    minutesLater = 3 * 24 * 60;
    expect(await app().resumeConfirmations()).toBe(0);
    await app().confirmDraft(ANA, draftId);
    expect(await tickets()).toHaveLength(1);
    expect(await announcements(conversationId)).toHaveLength(1);
    await expect(app().confirmDraft(ANA, draftId)).rejects.toMatchObject({
      message: 'This draft is no longer waiting for confirmation.',
    });
  });
});

it('a critical ticket still reaches N2 when the process stops before the handoff', async () => {
  const { conversationId, draftId } = await pendingDraft('critical');
  await confirmAndStop(app({ serviceDesk: deskWith(() => ({ transferTicket: never })) }), draftId);
  minutesLater = 4;
  await app().resumeConfirmations();
  expect(await repo.findById(conversationId)).toMatchObject({ status: 'waiting_analyst', handoffGroup: 'N2' });
  expect(await tickets()).toMatchObject([{ priority: 'critical', assignedGroup: 'N2' }]);
  expect(await announcements(conversationId)).toHaveLength(1);
});

describe('the ticket system is down when the draft is confirmed', () => {
  it('the conversation keeps one record, and the draft can be confirmed again', async () => {
    const { conversationId, draftId } = await pendingDraft();
    const down = app({ serviceDesk: (await createServiceDesk({ down: true })).access });
    for (let i = 0; i < 2; i++) {
      await expect(down.confirmDraft(ANA, draftId)).rejects.toMatchObject({ status: 503 });
    }
    const records = (await repo.listMessages(conversationId)).filter((m) => m.role === 'system');
    expect(records.map((m) => m.text)).toEqual([
      `The ticket system did not answer when draft ${draftId} was confirmed · 10:00. The draft is still here: press Confirm again shortly. It is never saved twice.`,
    ]);
    await app().sendEmployeeMessage(ANA, 'yes');
    expect(await tickets()).toHaveLength(1);
  });

  it('also when the app was finishing it by itself, in a conversation that was closed', async () => {
    const { conversationId, draftId } = await pendingDraft();
    await confirmAndStop(stops['before the ticket is created']!(), draftId);
    await app().startNew(ANA);
    minutesLater = 4;
    await app({ serviceDesk: (await createServiceDesk({ down: true })).access }).resumeConfirmations();
    expect((await repo.listMessages(conversationId)).at(-1)?.text).toMatch(/Start a new conversation to try again\.$/);
    expect((await drafts.drafts.findById(draftId))?.view.status).toBe('pending');
  });
});
