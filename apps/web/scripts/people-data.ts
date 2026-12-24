/**
 * What the app keeps about one person: to give it to them, or to delete it.
 *
 *   npm run people-data -- export maria@company.com            writes exports/maria@company.com.json
 *   npm run people-data -- delete maria@company.com            only shows what would be deleted
 *   npm run people-data -- delete maria@company.com --yes      deletes it
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openAppDatabase } from '../src/server/db/open';
import { PeopleData } from '../src/server/privacy/people-data';
import { databases, root } from './databases';

const [action, email, yes] = process.argv.slice(2);
if ((action !== 'export' && action !== 'delete') || !email?.includes('@')) {
  console.error('Use: npm run people-data -- export|delete person@company.com');
  process.exit(1);
}
const app = databases.find((d) => d.file === 'app.db')!;
const db = await openAppDatabase(app.url, app.token);
const people = new PeopleData(db);
const data = await people.export(email);
const messages = data.conversations.reduce((n, c) => n + c.messages.length, 0);
const open = data.conversations.filter((c) => c.status !== 'closed').length;
console.log(
  `${email}: ${data.conversations.length} conversation(s), ${open} of them open, ${messages} message(s), ${data.sessions.length} session(s).`,
);

if (data.conversations.length + data.sessions.length === 0) {
  console.log('Nothing to do.');
} else if (action === 'export') {
  const folder = join(root, 'exports');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, `${email.replace(/[^\w.@+-]/g, '_')}.json`);
  writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600 });
  console.log(`Saved in ${file}. It has everything this person wrote: delete it after sending it.`);
} else if (yes === '--yes') {
  const { conversations, sessions } = await people.deletePerson(email);
  console.log(`Deleted: ${conversations} conversation(s) and ${sessions} session(s). Backups still have them.`);
} else {
  console.log('Nothing was deleted. This cannot be undone: to go ahead, repeat with --yes at the end.');
}
if (action === 'delete') console.log('The tickets of this person are in the ticket system, and are not part of this.');
db.close();
