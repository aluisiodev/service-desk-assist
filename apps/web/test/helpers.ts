import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, openDatabase, seed } from '@deskmate/service-desk';
import { createServiceDeskClient } from '@deskmate/service-desk-client';
import type { ServiceDeskAccess } from '@/server/agent/types';
import type { SessionUser } from '@/server/auth/sessions';
import type { Client } from '@libsql/client';
import { ConversationRepository } from '@/server/conversations/repository';
import { DraftRepository } from '@/server/drafts/repository';
import { DraftService } from '@/server/drafts/service';
import { openAppDatabase } from '@/server/db/open';

export const NOW = new Date('2026-10-27T10:00:00-03:00');
const API_KEY = 'test-api-key-0123456789';

export const LAURA: SessionUser = {
  employeeId: 'emp-laura',
  name: 'Laura Martins',
  email: 'laura.martins@empresa.example',
  department: 'Financeiro',
  role: 'employee',
  supportGroup: null,
};
export const GUSTAVO: SessionUser = {
  employeeId: 'laura-gustavo',
  name: 'Gustavo Reis',
  email: 'gustavo.reis@empresa.example',
  department: 'TI · Service desk',
  role: 'analyst',
  supportGroup: 'N2',
};
export const CAMILA: SessionUser = {
  ...GUSTAVO,
  employeeId: 'laura-camila',
  name: 'Camila Duarte',
  supportGroup: 'N1',
};

const tempUrl = (name: string) => `file:${join(mkdtempSync(join(tmpdir(), 'deskmate-web-')), name)}`;

const databases = new WeakMap<ConversationRepository, Client>();

/** Banco do app vazio, num arquivo temporário. */
export async function createConversationRepo(): Promise<ConversationRepository> {
  const db = await openAppDatabase(tempUrl('app.db'));
  const repo = new ConversationRepository(db);
  databases.set(repo, db);
  return repo;
}

/** Serviço de rascunhos no mesmo banco do repositório de conversas. */
export function draftsFor(repo: ConversationRepository): DraftService {
  const db = databases.get(repo);
  if (!db) throw new Error('Repositório sem banco de teste');
  return new DraftService(new DraftRepository(db), repo);
}

/** Service desk real (em memória do processo, sem rede) com os dados de exemplo. */
export async function createServiceDesk(opts: { down?: boolean } = {}) {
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
  const client = createServiceDeskClient(options);
  const access: ServiceDeskAccess = {
    forActor: (id, o) =>
      createServiceDeskClient({ ...options, ...(o?.onRetry ? { onRetry: o.onRetry } : {}) }).forActor(id, {
        viaAgent: true,
      }),
    searchArticles: (q, limit) => client.searchArticles(q, limit),
  };
  return { app, client, access };
}
