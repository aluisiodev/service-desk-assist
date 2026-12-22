import { loadConfig } from '../config';
import { openDatabase } from '../db/client';
import { seedIfEmpty } from '../seed/seed';

const config = loadConfig();
const db = await openDatabase(config.databaseUrl, config.databaseAuthToken);
const seeded = await seedIfEmpty(db, new Date());
console.log(
  seeded
    ? '[service-desk] sample data created.'
    : '[service-desk] the database already has data; use npm run db:reset to recreate it.',
);
db.close();
