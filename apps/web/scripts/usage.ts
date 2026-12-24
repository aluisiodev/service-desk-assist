/**
 * What the assistant did lately and how many tokens it spent. It only reads, and shows nothing
 * people wrote.
 *
 *   npm run usage            the last 30 days
 *   npm run usage -- 7       the last 7 days
 */
import { openAppDatabase } from '../src/server/db/open';
import { describeUsage, usageSince } from '../src/server/usage/report';
import { databases } from './databases';

const days = Number(process.argv[2] ?? 30);
if (!Number.isInteger(days) || days < 1) {
  console.error('Use: npm run usage -- 30');
  process.exit(1);
}
const app = databases.find((d) => d.file === 'app.db')!;
const db = await openAppDatabase(app.url, app.token);
const since = new Date(Date.now() - days * 24 * 60 * 60_000);
console.log(`Conversations started in the last ${days} day(s)\n`);
console.log(describeUsage(await usageSince(db, since)));
db.close();
