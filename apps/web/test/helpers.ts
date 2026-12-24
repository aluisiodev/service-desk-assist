import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, openDatabase, seed } from '@sda/service-desk';
import { createBuiltInDesk } from '@sda/service-desk-client';
import { createTicketDesk } from '@sda/ticket-desk';
import { agentAccess } from '@/server/agent/types';
import type { SessionUser } from '@/server/auth/sessions';
import type { Client } from '@libsql/client';
import { ConversationRepository } from '@/server/conversations/repository';
import { DraftRepository } from '@/server/drafts/repository';
import { DraftService } from '@/server/drafts/service';
import { openAppDatabase } from '@/server/db/open';
import { OperationLogRepository } from '@/server/tickets/operation-log';

export const NOW = new Date('2026-10-27T10:00:00-03:00');
const API_KEY = 'test-api-key-0123456789';

export const ANA: SessionUser = {
  employeeId: 'emp-ana',
  name: 'Ana Souza',
  email: 'ana.souza@example.com',
  department: 'Finance',
  role: 'employee',
  supportGroup: null,
};
export const RAFAEL: SessionUser = {
  employeeId: 'ana-rafael',
  name: 'Rafael Lima',
  email: 'rafael.lima@example.com',
  department: 'IT · Service desk',
  role: 'analyst',
  supportGroup: 'N2',
};
export const JULIANA: SessionUser = { ...RAFAEL, employeeId: 'ana-juliana', name: 'Juliana Costa', supportGroup: 'N1' };

const tempUrl = (name: string) => `file:${join(mkdtempSync(join(tmpdir(), 'sda-web-')), name)}`;

const databases = new WeakMap<ConversationRepository, Client>();

/** Empty app database, in a temporary file. */
export async function createConversationRepo(): Promise<ConversationRepository> {
  const db = await openAppDatabase(tempUrl('app.db'));
  const repo = new ConversationRepository(db);
  databases.set(repo, db);
  return repo;
}

/** The database behind a repository created here. */
export function databaseOf(repo: ConversationRepository): Client {
  const db = databases.get(repo);
  if (!db) throw new Error('Repository without a test database');
  return db;
}

/** Draft service on the same database as the conversation repository. */
export function draftsFor(repo: ConversationRepository): DraftService {
  return new DraftService(new DraftRepository(databaseOf(repo)), repo);
}

/**
 * Real service desk (in process memory, no network) with the sample data. `appDb` is where the
 * writes are logged: the app keeps them next to the conversations.
 */
export async function createServiceDesk(opts: { down?: boolean; appDb?: Client } = {}) {
  const db = await openDatabase(tempUrl('sd.db'));
  await seed(db, NOW);
  const app = createApp({
    db,
    apiKey: API_KEY,
    clock: () => NOW,
    chaos: opts.down
      ? { failureRate: 1, outageMs: 60_000, latencyMs: 0 }
      : { failureRate: 0, outageMs: 0, latencyMs: 0 },
  });
  const options = {
    baseUrl: 'http://sd.test',
    apiKey: API_KEY,
    fetch: ((input, init) => Promise.resolve(app.request(String(input), init))) as typeof fetch,
    sleep: async () => {},
  };
  const client = createTicketDesk({
    ...createBuiltInDesk(options),
    operations: new OperationLogRepository(opts.appDb ?? (await openAppDatabase(tempUrl('operations.db')))),
    clock: () => NOW,
  });
  const access = agentAccess(client);
  return { app, client, access };
}
