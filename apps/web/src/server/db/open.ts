import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { APP_SCHEMA_SQL } from './schema';

/**
 * Opens the app database (creating the folder if it is a file) and applies the schema. Accepts
 * a local file (`file:`) or a remote libSQL (`libsql://…` on Turso, with a token).
 */
export async function openAppDatabase(url: string, authToken?: string): Promise<Client> {
  if (url.startsWith('file:')) {
    const path = url.slice('file:'.length);
    if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  }
  const db = createClient(authToken ? { url, authToken } : { url });
  await db.executeMultiple(`PRAGMA foreign_keys = ON;\n${APP_SCHEMA_SQL}`);
  return db;
}

/** Deletes sessions, conversations, messages, drafts, ticket operations and the AI quota, and recreates the empty tables. */
export async function resetAppDatabase(db: Client): Promise<void> {
  // Messages and drafts reference conversations, so they go first.
  const tables = ['ticket_drafts', 'messages', 'conversations', 'sessions', 'ai_usage', 'ticket_operations'];
  await db.executeMultiple(tables.map((t) => `DROP TABLE IF EXISTS ${t};`).join('\n'));
  await db.executeMultiple(APP_SCHEMA_SQL);
}
