/**
 * Puts a backup back in the databases of .env. Stop the app first.
 *
 *   npm run db:restore -- backups/2026-12-24T12-30-00
 *   npm run db:restore -- backups/2026-12-24T12-30-00 --replace    deletes what is there now
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { connect } from '../src/server/db/open';
import { copyDatabase, countRows } from '../src/server/db/copy';
import { databases, describeRows, root } from './databases';

const args = process.argv.slice(2);
const folder = args.find((a) => !a.startsWith('--'));
const replace = args.includes('--replace');
const found = folder ? databases.filter((d) => existsSync(join(resolve(root, folder), d.file))) : [];
if (!folder || found.length === 0) {
  console.error(folder ? `No backup of these databases in ${folder}.` : 'Say which folder to restore.');
  process.exit(1);
}

const targets = await Promise.all(
  found.map(async (d) => {
    const db = connect(d.url, d.token);
    return { ...d, db, now: await countRows(db) };
  }),
);
// Everything is checked before anything is written.
const busy = targets.filter((t) => Object.values(t.now).some((n) => n > 0));
if (busy.length > 0 && !replace) {
  for (const t of busy) console.error(`✗ ${t.label} is not empty: ${describeRows(t.now)}`);
  console.error('\nNothing was changed. To delete that and restore the backup, add --replace.');
  process.exit(1);
}
for (const t of targets) {
  const from = connect(`file:${join(resolve(root, folder), t.file)}`);
  await copyDatabase(from, t.db);
  console.log(`✓ ${t.label}: ${describeRows(await countRows(t.db))}`);
  from.close();
  t.db.close();
}
console.log('\nRestored. Start the app again.');
