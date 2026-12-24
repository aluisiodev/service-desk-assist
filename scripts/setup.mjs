/**
 * Asks a few questions and writes .env.
 *
 *   npm run setup
 *
 * It works before `npm install`. With an existing .env, the current values are the suggestions, the
 * rest of the file stays as it is, and a copy is kept in .env.backup.
 */
import { chownSync, copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseEnv, quote, updateEnv } from './env-file.mjs';
import { askEverything } from './questions.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = join(root, '.env');
const exists = existsSync(envFile);
const content = readFileSync(exists ? envFile : join(root, '.env.example'), 'utf8');

const input = createInterface({ input: process.stdin, output: process.stdout });
const lines = input[Symbol.asyncIterator]();

/** @param {string} prompt */
async function readLine(prompt) {
  input.setPrompt(prompt);
  input.prompt();
  const { value, done } = await lines.next();
  if (done) {
    console.log('\nCanceled. Nothing was changed.');
    process.exit(1);
  }
  return String(value).trim();
}

/** Never shows a saved key in full. @param {string} name @param {string} value */
const shown = (name, value) => (/key|token|secret/i.test(name) && value.length > 4 ? `…${value.slice(-4)}` : value);

/** @type {import('./questions.mjs').Terminal} */
const terminal = {
  say: (text) => console.log(text),
  async ask({ text, fallback = '', optional = false, check }) {
    const hint = fallback ? ` [${shown(text, fallback)}]` : optional ? ' (Enter to skip)' : '';
    for (;;) {
      const answer = (await readLine(`  ${text}${hint}: `)) || fallback;
      let problem = answer === '' ? (optional ? null : 'This one is required.') : (check?.(answer) ?? null);
      try {
        quote(answer);
      } catch (err) {
        problem = err instanceof Error ? err.message : String(err);
      }
      if (problem === null) return answer;
      console.log(`  ${problem}`);
    }
  },
  async choose(text, options, fallback) {
    console.log(`  ${text}`);
    options.forEach((o, i) => console.log(`    ${i + 1}) ${o.label}`));
    const standard = Math.max(
      0,
      options.findIndex((o) => o.value === fallback),
    );
    for (;;) {
      const answer = await readLine(`  Number [${standard + 1}]: `);
      const chosen = options[answer === '' ? standard : Number(answer) - 1];
      if (chosen) return chosen.value;
      console.log(`  Type a number from 1 to ${options.length}.`);
    }
  },
};

console.log('Service-desk assist setup. Press Enter to accept the value in [brackets].');
const answers = await askEverything(terminal, exists ? parseEnv(content) : {});
input.close();

if (exists) copyFileSync(envFile, join(root, '.env.backup'));
// Only the owner can read it: the file has keys.
writeFileSync(envFile, updateEnv(content, answers), { mode: 0o600 });
// Inside Docker this runs as root, and on Linux the files would not belong to the person who asked.
const { uid, gid } = statSync(root);
if (process.getuid?.() === 0 && uid !== 0) {
  for (const file of [envFile, join(root, '.env.backup')]) if (existsSync(file)) chownSync(file, uid, gid);
}

console.log(`
Saved to .env${exists ? ' (the previous one is in .env.backup)' : ''}.

With Docker:
  docker compose up -d --build
  docker compose exec app npm run doctor

Without Docker:
  npm install
  npm run dev
  npm run doctor        (in another terminal)

Then open http://localhost:3000`);
