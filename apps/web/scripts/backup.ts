/**
 * Copies the databases to a new folder. The app can stay on.
 *
 *   npm run db:backup                    backups/2026-12-24T12-30-00/
 *   npm run db:backup -- /other/folder   /other/folder/2026-12-24T12-30-00/
 *
 * The copy has everything people wrote: keep it as safe as the database.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { connect } from '../src/server/db/open';
import { copyDatabase, countRows } from '../src/server/db/copy';
import { databases, describeRows, localPath, root } from './databases';

const at = new Date().toISOString().slice(0, 19).replaceAll(':', '-');
const folder = join(resolve(root, process.argv[2] ?? 'backups'), at);
mkdirSync(folder, { recursive: true, mode: 0o700 });

for (const { file, label, url, token } of databases) {
  const path = localPath(url);
  if (path && !existsSync(path)) {
    console.log(`- ${label}: there is no database yet.`);
    continue;
  }
  const from = connect(url, token);
  const to = connect(`file:${join(folder, file)}`);
  await copyDatabase(from, to);
  console.log(`✓ ${label}: ${describeRows(await countRows(to))}`);
  from.close();
  to.close();
}
console.log(`\nSaved in ${folder}`);
