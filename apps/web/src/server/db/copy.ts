import type { Client, InStatement, InValue } from '@libsql/client';

/** Backup and restore: copies a whole database, local or remote, to another one. */

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
/** Tables of SQLite and of the hosting itself. */
const INTERNAL = /^(sqlite_|libsql_|_litestream)/;

async function schemaOf(db: Client): Promise<{ type: string; name: string; sql: string }[]> {
  const { rows } = await db.execute(
    `SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND type IN ('table', 'index') ORDER BY rowid`,
  );
  return rows
    .map((r) => ({ type: String(r.type), name: String(r.name), sql: String(r.sql) }))
    .filter((x) => !INTERNAL.test(x.name));
}

/** Rows per table, without the record of the database updates. */
export async function countRows(db: Client): Promise<Record<string, number>> {
  const tables = (await schemaOf(db)).filter((x) => x.type === 'table' && x.name !== 'schema_migrations');
  if (tables.length === 0) return {};
  const counts = await db.batch(
    tables.map((t) => `SELECT COUNT(*) AS n FROM ${quoted(t.name)}`),
    'read',
  );
  return Object.fromEntries(tables.map((t, i) => [t.name, Number(counts[i]!.rows[0]!.n)]));
}

/**
 * Makes `to` an exact copy of `from`, deleting what `to` had. Everything is read at the same moment
 * and written in one transaction: a failure in the middle leaves `to` as it was.
 */
export async function copyDatabase(from: Client, to: Client): Promise<void> {
  const schema = await schemaOf(from);
  const tables = schema.filter((x) => x.type === 'table');
  const contents = await from.batch(
    tables.map((t) => `SELECT * FROM ${quoted(t.name)}`),
    'read',
  );
  const counters = schema.some((x) => /AUTOINCREMENT/i.test(x.sql))
    ? (await from.execute('SELECT name, seq FROM sqlite_sequence')).rows
    : [];

  const old = (await schemaOf(to)).filter((x) => x.type === 'table');
  const statements: InStatement[] = [
    'PRAGMA defer_foreign_keys = ON',
    ...old.reverse().map((t) => `DROP TABLE ${quoted(t.name)}`),
    ...schema.map((x) => x.sql),
    ...tables.flatMap((t, i) => {
      const { columns, rows } = contents[i]!;
      const sql = `INSERT INTO ${quoted(t.name)} (${columns.map(quoted).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
      return rows.map((row) => ({ sql, args: columns.map((c) => row[c] as InValue) }));
    }),
    // Numbers already used are never used again, even those of rows that were deleted.
    ...counters.flatMap((c) => [
      { sql: 'DELETE FROM sqlite_sequence WHERE name = ?', args: [c.name as InValue] },
      { sql: 'INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)', args: [c.name as InValue, c.seq as InValue] },
    ]),
  ];
  await to.batch(statements, 'write');
}
