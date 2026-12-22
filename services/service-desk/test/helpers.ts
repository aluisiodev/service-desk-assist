import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@libsql/client';
import { createApp } from '../src/app';
import type { ChaosOptions } from '../src/context';
import { openDatabase } from '../src/db/client';
import { seed } from '../src/seed/seed';

export const API_KEY = 'test-api-key-0123456789';
/** Tuesday, 2026-10-27, 10:00 AM in São Paulo. */
export const NOW = new Date('2026-10-27T10:00:00-03:00');

export const NO_CHAOS: ChaosOptions = { failureRate: 0, outageMs: 0, latencyMs: 0 };

export interface TestServer {
  readonly db: Client;
  readonly app: ReturnType<typeof createApp>;
  /** Makes a request already carrying the API key and, if given, the employee. */
  call(
    path: string,
    init?: { method?: string; actor?: string; body?: unknown; headers?: Record<string, string> },
  ): Promise<Response>;
}

export async function createTestServer(opts: { chaos?: ChaosOptions; now?: Date } = {}): Promise<TestServer> {
  const dir = mkdtempSync(join(tmpdir(), 'sda-sd-'));
  const db = await openDatabase(`file:${join(dir, 'test.db')}`);
  const now = opts.now ?? NOW;
  await seed(db, now);
  const app = createApp({ db, apiKey: API_KEY, chaos: opts.chaos ?? NO_CHAOS, clock: () => now });
  return {
    db,
    app,
    call(path, init = {}) {
      const headers: Record<string, string> = { 'x-api-key': API_KEY, ...init.headers };
      if (init.actor) headers['x-actor-id'] = init.actor;
      if (init.body !== undefined) headers['content-type'] = 'application/json';
      return Promise.resolve(
        app.request(path, {
          method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
          headers,
          ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        }),
      );
    },
  };
}

export const ANA = 'emp-ana';
export const BRUNO = 'emp-bruno';
export const DIEGO = 'emp-diego';
export const RAFAEL = 'ana-rafael';

export const vpnTicket = {
  type: 'INC',
  category: 'network_vpn',
  title: "VPN won't connect on my laptop — error 809",
  description: 'Since yesterday my laptop (Windows 11) has not connected to the VPN and shows error 809.',
  priority: 'high',
  priorityReason: 'A commitment today depends on the fix.',
  impact: 'individual',
} as const;
