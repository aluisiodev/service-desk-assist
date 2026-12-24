import { describe, expect, it } from 'vitest';
import { BasicResponder } from '@/server/agent/basic-responder';
import { toModelMessages } from '@/server/agent/llm/history';
import { SessionRepository } from '@/server/auth/sessions';
import { ConversationService } from '@/server/conversations/service';
import { DraftRepository } from '@/server/drafts/repository';
import { silentLogger } from '@/server/log';
import { PeopleData } from '@/server/privacy/people-data';
import { withoutSecrets } from '@/server/privacy/secrets';
import { OperationLogRepository } from '@/server/tickets/operation-log';
import { ANA, createConversationRepo, createServiceDesk, databaseOf, draftsFor, NOW, RAFAEL } from './helpers';

const DAY = 24 * 60 * 60_000;
const daysLater = (n: number) => new Date(NOW.getTime() + n * DAY);
const BRUNO = { ...ANA, employeeId: 'emp-bruno', name: 'Bruno', email: 'bruno.carvalho@example.com' };

async function setup() {
  let now = NOW;
  const repo = await createConversationRepo();
  const db = databaseOf(repo);
  const { access, client } = await createServiceDesk({ appDb: db });
  const drafts = draftsFor(repo);
  const service = new ConversationService({
    repo,
    responder: new BasicResponder(access, drafts),
    serviceDesk: access,
    drafts,
    clock: () => now,
    log: silentLogger,
  });
  const count = async (table: string) =>
    Number((await db.execute(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0]!.n as number);
  return { repo, db, service, client, count, people: new PeopleData(db), at: (d: Date) => void (now = d) };
}

/** A conversation with a confirmed draft, a reply saved to the ticket and a handoff. */
async function fullConversation(kit: Awaited<ReturnType<typeof setup>>, user = ANA) {
  const { service, client } = kit;
  const { conversation } = await service.sendEmployeeMessage(user, 'INC-20311: it is worse today');
  const draft = await new DraftRepository(kit.db).findPending(conversation.id);
  if (draft) await service.confirmDraft(user, draft.view.id);
  await service.sendEmployeeMessage(user, 'Talk to an analyst');
  await service.assume(RAFAEL, conversation.id);
  const reply = await service.sendAnalystMessage(RAFAEL, conversation.id, 'On my way');
  await client
    .forActor(RAFAEL.employeeId)
    .addComment('INC-20311', { body: 'On my way' }, `reply-${reply.id}-INC-20311`);
  return conversation.id;
}

describe('retention', () => {
  it('deletes a closed conversation with everything about it, and nothing else', async () => {
    const kit = await setup();
    const old = await fullConversation(kit);
    await kit.service.closeByAnalyst(RAFAEL, old);
    expect(await kit.count('ticket_operations')).toBeGreaterThan(1);
    const ticketEvents = await kit.client.forActor(ANA.employeeId).getTicketEvents('INC-20311');

    kit.at(daysLater(20));
    const recent = await fullConversation(kit, BRUNO);
    const operationsOfRecent = (
      await kit.db.execute({ sql: 'SELECT key FROM ticket_operations WHERE key LIKE ?', args: [`%${recent}%`] })
    ).rows.length;

    expect(await kit.people.deleteOld(30, daysLater(29))).toBe(0);
    expect(await kit.people.deleteOld(30, daysLater(31))).toBe(1);
    expect(await kit.repo.findById(old)).toBeNull();
    expect(await kit.repo.findById(recent)).not.toBeNull();
    const { rows } = await kit.db.execute('SELECT DISTINCT conversation_id AS id FROM messages');
    expect(rows.map((r) => r.id)).toEqual([recent]);
    const keys = (await kit.db.execute('SELECT key FROM ticket_operations')).rows.map((r) => String(r.key));
    expect(keys.some((k) => k.includes(old))).toBe(false);
    expect(keys.filter((k) => k.includes(recent))).toHaveLength(operationsOfRecent);
    // The ticket is in the ticket system and keeps its history.
    expect(await kit.client.forActor(ANA.employeeId).getTicketEvents('INC-20311')).toHaveLength(
      ticketEvents.length + 1,
    );
  });

  it('one left with the assistant expires too, but not one that needs an analyst', async () => {
    const kit = await setup();
    const left = await kit.service.getOrStart(BRUNO);
    const waiting = await fullConversation(kit);
    expect(await kit.people.deleteOld(7, daysLater(400))).toBe(1);
    expect(await kit.repo.findById(left.id)).toBeNull();
    expect(await kit.repo.findById(waiting)).not.toBeNull();
    // Whoever still has it open in the browser gets a new one.
    expect((await kit.service.snapshotFor(BRUNO, 0, left.id)).conversation.id).not.toBe(left.id);
  });

  it('deletes many at once, and never reuses the number of a deleted draft', async () => {
    const kit = await setup();
    const drafts = new DraftRepository(kit.db);
    const content = { kind: 'comment', data: { ticketId: 'INC-1', ticketTitle: 't', text: 'more' } } as const;
    let last = '';
    for (let i = 0; i < 120; i++) {
      const c = await kit.repo.createIfNoneActive({ ...ANA, id: `emp-${i}` }, NOW);
      last = (await drafts.create(c.id, `emp-${i}`, content, NOW)).view.id;
    }
    expect(await kit.people.deleteOld(30, daysLater(31))).toBe(120);
    const c = await kit.service.getOrStart(ANA);
    const next = (await drafts.create(c.id, ANA.employeeId, content, NOW)).view.id;
    expect(Number(next.slice(2))).toBe(Number(last.slice(2)) + 1);
  });

  it('0 keeps the conversations, and only the sessions that ended go away', async () => {
    const kit = await setup();
    await kit.service.getOrStart(ANA);
    await new SessionRepository(kit.db).create({ ...ANA, id: ANA.employeeId }, { remember: false, now: NOW });
    expect(await kit.people.deleteOld(0, daysLater(400))).toBe(0);
    expect(await kit.count('conversations')).toBe(1);
    expect(await kit.count('sessions')).toBe(0);
  });

  it('the key of a form request stays while the form may still send it again', async () => {
    const kit = await setup();
    const log = new OperationLogRepository(kit.db);
    await log.begin({ actorId: 'emp-ana', key: 'workspace:abc' } as never, NOW);
    await kit.people.deleteOld(7, daysLater(29));
    expect(await kit.count('ticket_operations')).toBe(1);
    await kit.people.deleteOld(7, daysLater(31));
    expect(await kit.count('ticket_operations')).toBe(0);
  });
});

describe('data of one person', () => {
  it('exports and deletes only theirs, open conversations too', async () => {
    const kit = await setup();
    await fullConversation(kit);
    const bruno = await kit.service.getOrStart(BRUNO);
    await new SessionRepository(kit.db).create({ ...ANA, id: ANA.employeeId }, { remember: true, now: NOW });

    const data = await kit.people.export('Ana.Souza@Example.com');
    expect(data.conversations).toHaveLength(1);
    expect(data.conversations[0]!.messages[0]).toMatchObject({
      from: 'Ana Souza',
      text: 'INC-20311: it is worse today',
    });
    expect(data.conversations[0]!.drafts[0]).toMatchObject({ status: 'confirmed' });
    expect(data.sessions).toHaveLength(1);
    expect(JSON.stringify(data)).not.toContain(BRUNO.email);

    expect(await kit.people.deletePerson('Ana.Souza@Example.com')).toEqual({ conversations: 1, sessions: 1 });
    expect(await kit.people.export(ANA.email)).toMatchObject({ conversations: [], sessions: [] });
    expect(await kit.count('ticket_operations')).toBe(0);
    expect(await kit.repo.findById(bruno.id)).not.toBeNull();
  });
});

describe('passwords and card numbers', () => {
  it.each([
    ['my password is Abc123!', 'my password is [password removed]'],
    ['password: hunter2, it does not work', 'password: [password removed], it does not work'],
    ['I changed my password to Winter2026.', 'I changed my password to [password removed].'],
    ['minha senha é Teste@2026', 'minha senha é [password removed]'],
    ['minha senha do email é Abc@123', 'minha senha do email é [password removed]'],
    ['a senha da rede agora é inverno2026', 'a senha da rede agora é [password removed]'],
    ['minha senha e Abc@123', 'minha senha e [password removed]'],
    ['Senha do email: Abc@123', 'Senha do email: [password removed]'],
    ['user ana, password Abc123!', 'user ana, password [password removed]'],
    ['my password for the VPN is hunter2', 'my password for the VPN is [password removed]'],
    ['troquei minha senha para Verao2026', 'troquei minha senha para [password removed]'],
    ['reset my password to Abc@123 please', 'reset my password to [password removed] please'],
    ['charge it to 4111 1111 1111 1111 please', 'charge it to [card number removed] please'],
  ])('takes it out of "%s"', (text, clean) => expect(withoutSecrets(text)).toBe(clean));

  it.each([
    'my password is not working',
    'my SAP password is blocked!!',
    'password is expired since 2026',
    'password: error 0x80070005',
    'reset my password: INC-20311',
    'password is locked after 5 attempts',
    'I cannot reset the password to Office365',
    'I forgot the password to Office365!',
    'I need to reset my password to SAP2000',
    'I changed the password to Office365 and now it is blocked',
    'the password for Windows11 is not accepted',
    'I forgot my password for user ana1',
    'reset the password for my user: ana.silva2',
    'reset the password ana.silva2@example.com',
    'password reset: https://reset.example.com/a1?x=2',
    'não consigo trocar a senha do Office365',
    'esqueci a senha para o SAP2000',
    'a senha do email não funciona desde 2025',
    'the password INC-20311 is about',
    'the serial number is 5012345678900',
    'call me at +55 11 98765-4321',
  ])('leaves "%s" as it is', (text) => expect(withoutSecrets(text)).toBe(text));

  it('it is gone before the message is stored', async () => {
    const kit = await setup();
    const { messages } = await kit.service.sendEmployeeMessage(ANA, 'My password is Abc123! and the VPN fails');
    expect(messages[0]!.text).toBe('My password is [password removed] and the VPN fails');
    expect(JSON.stringify((await kit.db.execute('SELECT * FROM messages')).rows)).not.toContain('Abc123');
  });

  it('a temporary password from an analyst reaches the employee, not the AI', () => {
    const base = { seq: 1, blocks: [], trace: null, authorName: 'Rafael', createdAt: NOW.toISOString() };
    const messages = toModelMessages([
      { ...base, id: 'a', role: 'employee', text: 'Hi' },
      { ...base, id: 'b', role: 'analyst', text: 'Your new password is Temp1234' },
    ]);
    expect(messages[1]!.content).toBe('(Analyst Rafael wrote): Your new password is [password removed]');
  });
});
