import type { Client } from '@libsql/client';
import { logger } from '../log';
import { MIGRATIONS, type Migration } from './schema';

const log = logger('database');

async function appliedVersions(db: Client): Promise<Set<number>> {
  const { rows } = await db.execute('SELECT version FROM schema_migrations');
  return new Set(rows.map((r) => Number(r.version)));
}

/**
 * Brings the database to the version this app needs. Each migration is one transaction together
 * with its record, so it either happened or did not. Two instances starting at the same time are
 * fine: the second one finds the record and goes on.
 */
export async function migrate(db: Client, migrations: readonly Migration[] = MIGRATIONS): Promise<void> {
  await db.execute(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)',
  );
  const applied = await appliedVersions(db);
  for (const { version, name, statements } of migrations) {
    if (applied.has(version)) continue;
    const record = {
      sql: 'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
      args: [version, name, new Date().toISOString()],
    };
    try {
      await db.batch([record, ...statements], 'write');
      if (applied.size > 0) log.info('database updated', { version, name });
    } catch (err) {
      if ((await appliedVersions(db)).has(version)) continue;
      throw new Error(`Database update ${version} (${name}) failed. Nothing of it was saved.`, { cause: err });
    }
  }
  const latest = Math.max(0, ...migrations.map((m) => m.version));
  const newer = [...applied].filter((v) => v > latest);
  if (newer.length > 0) log.warn('the database was already used by a newer version of the app', { version: newer[0] });
}
