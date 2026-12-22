import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { SCHEMA_SQL } from './schema';

/**
 * Opens the database (creating the folder if it is a local file) and applies the schema. Accepts
 * a local file (`file:`) or a remote libSQL (`libsql://…` on Turso, with a token).
 */
export async function openDatabase(url: string, authToken?: string): Promise<Client> {
  if (url.startsWith('file:')) {
    const path = url.slice('file:'.length);
    if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  }
  const db = createClient(authToken ? { url, authToken } : { url });
  await migrate(db);
  return db;
}

export async function migrate(db: Client): Promise<void> {
  await db.executeMultiple(SCHEMA_SQL);
}
