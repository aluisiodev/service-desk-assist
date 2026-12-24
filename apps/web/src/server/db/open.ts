import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { migrate } from './migrate';

/**
 * Connects to a local file (`file:`, creating its folder) or to a remote libSQL (`libsql://…` on
 * Turso, with a token).
 */
export function connect(url: string, authToken?: string): Client {
  if (url.startsWith('file:')) {
    const path = url.slice('file:'.length);
    if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  }
  return createClient(authToken ? { url, authToken } : { url });
}

/** Opens the app database and brings it to the version this app needs. */
export async function openAppDatabase(url: string, authToken?: string): Promise<Client> {
  const db = connect(url, authToken);
  await db.execute('PRAGMA foreign_keys = ON');
  await migrate(db);
  return db;
}

/** Deletes sessions, conversations, messages, drafts, ticket operations and the AI quota, and recreates the empty tables. */
export async function resetAppDatabase(db: Client): Promise<void> {
  // Messages and drafts reference conversations, so they go first.
  const tables = [
    'ticket_drafts',
    'messages',
    'conversations',
    'sessions',
    'ai_usage',
    'ticket_operations',
    'schema_migrations',
  ];
  await db.batch(
    tables.map((t) => `DROP TABLE IF EXISTS ${t}`),
    'write',
  );
  await migrate(db);
}
