import { loadConfig } from '../config';
import { openDatabase } from '../db/client';
import { resetDatabase } from '../seed/seed';

const config = loadConfig();
const db = await openDatabase(config.databaseUrl, config.databaseAuthToken);
await resetDatabase(db, new Date());
const where = config.databaseUrl.startsWith('file:') ? 'local file' : new URL(config.databaseUrl).host;
console.log(`[service-desk] database recreated with the sample data (${where}).`);
db.close();
