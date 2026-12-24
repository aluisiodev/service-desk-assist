import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { copyDatabase, countRows } from '@/server/db/copy';
import { migrate } from '@/server/db/migrate';
import { connect, openAppDatabase } from '@/server/db/open';
import { MIGRATIONS, type Migration } from '@/server/db/schema';
import { DraftRepository } from '@/server/drafts/repository';
import { ConversationRepository } from '@/server/conversations/repository';
import { ANA, NOW } from './helpers';

const newUrl = () => `file:${join(mkdtempSync(join(tmpdir(), 'sda-db-')), 'app.db')}`;
const versions = async (db: Awaited<ReturnType<typeof openAppDatabase>>) =>
  (await db.execute('SELECT version FROM schema_migrations ORDER BY version')).rows.map((r) => Number(r.version));

const NOTE: Migration = {
  version: 1000,
  name: 'notes',
  statements: ['ALTER TABLE conversations ADD COLUMN note TEXT', "UPDATE conversations SET note = 'old'"],
};

describe('database updates', () => {
  it('versions are in order and never repeated', () => {
    const all = MIGRATIONS.map((m) => m.version);
    expect(all).toEqual([...new Set(all)].sort((a, b) => a - b));
  });

  it('runs each one once, keeping the data, also in a database from before there were updates', async () => {
    const url = newUrl();
    const db = await openAppDatabase(url);
    const repo = new ConversationRepository(db);
    await repo.createIfNoneActive({ ...ANA, id: ANA.employeeId }, NOW);
    await db.execute('DROP TABLE schema_migrations');

    const again = await openAppDatabase(url);
    expect(await versions(again)).toEqual(MIGRATIONS.map((m) => m.version));
    await migrate(again, [...MIGRATIONS, NOTE]);
    await migrate(again, [...MIGRATIONS, NOTE]);
    const { rows } = await again.execute('SELECT employee_name, note FROM conversations');
    expect(rows.map((r) => [r.employee_name, r.note])).toEqual([['Ana Souza', 'old']]);
  });

  it('one that fails halfway leaves nothing behind and runs again later', async () => {
    const db = await openAppDatabase(newUrl());
    const broken = { ...NOTE, statements: [NOTE.statements[0]!, 'INSERT INTO nowhere VALUES (1)'] };
    await expect(migrate(db, [...MIGRATIONS, broken])).rejects.toThrow(
      /1000 \(notes\) failed. Nothing of it was saved/,
    );
    await migrate(db, [...MIGRATIONS, NOTE]);
    expect((await versions(db)).at(-1)).toBe(1000);
  });

  it('two instances starting together, and one older than the database, both work', async () => {
    const url = newUrl();
    const [a, b] = [connect(url), connect(url)];
    await Promise.all([a, b].map((db) => db.execute('PRAGMA busy_timeout = 5000')));
    await Promise.all([migrate(a, [...MIGRATIONS, NOTE]), migrate(b, [...MIGRATIONS, NOTE])]);
    expect((await versions(a)).at(-1)).toBe(1000);
    await expect(migrate(b)).resolves.toBeUndefined();
  });
});

describe('backup and restore', () => {
  it('the copy has everything, and restoring it replaces what was there', async () => {
    const source = await openAppDatabase(newUrl());
    const repo = new ConversationRepository(source);
    const conversation = await repo.createIfNoneActive({ ...ANA, id: ANA.employeeId }, NOW);
    const text = `It's "broken"\n— não abre`;
    await repo.appendMessage(conversation.id, { role: 'employee', authorId: 'a', authorName: 'Ana', text }, NOW);
    const drafts = new DraftRepository(source);
    const content = { kind: 'comment', data: { ticketId: 'INC-1', ticketTitle: 't', text: 'more' } } as const;
    await drafts.create(conversation.id, ANA.employeeId, content, NOW);
    const last = await drafts.create(conversation.id, ANA.employeeId, content, NOW);
    await source.execute({ sql: 'DELETE FROM ticket_drafts WHERE id = ?', args: [last.view.id] });

    const target = await openAppDatabase(newUrl());
    await new ConversationRepository(target).createIfNoneActive({ ...ANA, id: 'someone-else' }, NOW);
    await copyDatabase(source, target);

    expect(await countRows(target)).toEqual(await countRows(source));
    const restored = new ConversationRepository(target);
    expect((await restored.listMessages(conversation.id, 0)).map((m) => m.text)).toEqual([text]);
    await migrate(target);
    // The number of the deleted draft is not used again: it is part of the key that avoids double tickets.
    const next = await new DraftRepository(target).create(conversation.id, ANA.employeeId, content, NOW);
    expect(Number(next.view.id.slice(2))).toBe(Number(last.view.id.slice(2)) + 1);
  });

  it('a copy that fails leaves the target as it was', async () => {
    const [source, target] = [connect(newUrl()), await openAppDatabase(newUrl())];
    await source.execute("CREATE TABLE odd (x TEXT CHECK (x <> 'bad'))");
    await source.execute('PRAGMA ignore_check_constraints = ON');
    await source.execute("INSERT INTO odd VALUES ('good'), ('bad')");
    await new ConversationRepository(target).createIfNoneActive({ ...ANA, id: ANA.employeeId }, NOW);
    await expect(copyDatabase(source, target)).rejects.toThrow();
    expect((await countRows(target)).conversations).toBe(1);
  });
});
