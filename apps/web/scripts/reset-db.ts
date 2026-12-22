/**
 * Empties the app database: sessions, conversations, messages, drafts and the AI quota.
 *
 *   npm run db:reset        (service desk and app)
 *   npm run db:reset:app    (app only)
 *
 * It uses APP_DATABASE_URL and APP_DATABASE_AUTH_TOKEN, from the terminal or from .env.
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openAppDatabase, resetAppDatabase } from '../src/server/db/open';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

const url = process.env.APP_DATABASE_URL?.trim() || 'file:data/app.db';
const db = await openAppDatabase(url, process.env.APP_DATABASE_AUTH_TOKEN?.trim() || undefined);
await resetAppDatabase(db);
console.log(`[app] database emptied (${url.startsWith('file:') ? 'local file' : new URL(url).host}).`);
db.close();
