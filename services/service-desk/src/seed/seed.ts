import type { Client } from '@libsql/client';
import { TicketSchema } from '@sda/domain';
import { migrate } from '../db/client';
import { TABLES_DROP_ORDER } from '../db/schema';
import { createRepositories } from '../context';
import { ARTICLES, EMPLOYEES, SEQUENCES, TICKETS, type RelativeTime } from './data';

const DAY_MS = 86_400_000;
/** The sample data was written for São Paulo (UTC-3, no daylight saving time). */
const SAMPLE_OFFSET_MS = -180 * 60_000;

/** Converts "N days ago at HH:MM (São Paulo)" to ISO, relative to `now`. */
export function resolveRelative(now: Date, rel: RelativeTime): string {
  const local = new Date(now.getTime() + SAMPLE_OFFSET_MS - rel.daysAgo * DAY_MS);
  local.setUTCHours(rel.hour, rel.minute ?? 0, 0, 0);
  let utc = local.getTime() - SAMPLE_OFFSET_MS;
  // "Today at 9 AM" cannot be in the future if the seed runs at 8 AM: cap it at now.
  if (utc > now.getTime()) utc = now.getTime();
  return new Date(utc).toISOString();
}

/** Stores all the sample data. Expects an empty database. */
export async function seed(db: Client, now: Date): Promise<void> {
  const repos = createRepositories(db);
  for (const e of EMPLOYEES) await repos.employees.insert(e);
  for (const a of ARTICLES) await repos.articles.insert(a);
  for (const s of TICKETS) {
    const ticket = TicketSchema.parse({
      ...s.ticket,
      createdAt: resolveRelative(now, s.createdAt),
      updatedAt: resolveRelative(now, s.events.at(-1)?.at ?? s.createdAt),
      slaReferenceAt: resolveRelative(now, s.slaReferenceAt),
      resolvedAt: s.resolvedAt ? resolveRelative(now, s.resolvedAt) : null,
    });
    await repos.tickets.insertWithId(
      ticket,
      s.events.map((e) => ({
        kind: e.kind,
        body: e.body,
        actor: { type: e.actorType, id: e.actorId },
        at: resolveRelative(now, e.at),
      })),
    );
  }
  for (const [name, value] of Object.entries(SEQUENCES)) await repos.tickets.setSequence(name, value);
}

/** Seeds only if the database has no employees yet. Returns true if it did. */
export async function seedIfEmpty(db: Client, now: Date): Promise<boolean> {
  const rs = await db.execute('SELECT COUNT(*) AS n FROM employees');
  const count = Number(rs.rows[0]?.['n'] ?? 0);
  if (count > 0) return false;
  await seed(db, now);
  return true;
}

/** Deletes everything and recreates it from scratch (npm run db:reset). */
export async function resetDatabase(db: Client, now: Date): Promise<void> {
  await db.executeMultiple(TABLES_DROP_ORDER.map((t) => `DROP TABLE IF EXISTS ${t};`).join('\n'));
  await migrate(db);
  await seed(db, now);
}
