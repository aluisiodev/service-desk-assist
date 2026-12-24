import { serve } from '@hono/node-server';
import { logger } from 'hono/logger';
import { Hono } from 'hono';
import { createApp } from './app';
import { loadConfig } from './config';
import { openDatabase } from './db/client';
import { syncPeople } from './people';
import { seedIfEmpty } from './seed/seed';

async function main(): Promise<void> {
  const config = loadConfig();
  const db = await openDatabase(config.databaseUrl, config.databaseAuthToken);
  const seeded = await seedIfEmpty(db, new Date());
  await syncPeople(db, config.people);

  const app = new Hono();
  app.use('*', logger());
  app.route('/', createApp({ db, apiKey: config.apiKey, chaos: config.chaos }));

  const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
    console.log(`[service-desk] listening on http://localhost:${info.port}`);
    console.log(`[service-desk] database: ${config.databaseUrl}${seeded ? ' (sample data created now)' : ''}`);
    const { failureRate, outageMs } = config.chaos;
    console.log(
      failureRate > 0
        ? `[service-desk] simulated instability: ${Math.round(failureRate * 100)}% chance of a ${outageMs} ms outage`
        : '[service-desk] simulated instability is off',
    );
    if (config.usingDevApiKey) console.warn('[service-desk] using the development API key (set SERVICE_DESK_API_KEY)');
  });

  const shutdown = () => {
    server.close();
    db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
