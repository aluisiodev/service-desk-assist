/**
 * Measures the Google Workspace integration with the legacy system failing on purpose.
 *
 *   npm run build && npm run benchmark:workspace           → 100 tickets
 *   npm run benchmark:workspace -- 30                      → 30 tickets
 *
 * Why: integrations/google-workspace/README.md says that retries and the Idempotency-Key survive outages without duplicating
 * tickets. This script produces the numbers behind that sentence. It starts the production build
 * and the service desk on their own ports, with temporary databases (yours are not touched), sends
 * the tickets over HTTP with the same retry policy as the Apps Script, sends all of them again with
 * the same keys, and counts the rows in the database. The result goes to docs/benchmarks.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { cpus, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { loadGs } from '../../../integrations/google-workspace/test/load-gs';

const TOTAL = Number(process.argv[2] ?? 100);
if (!Number.isInteger(TOTAL) || TOTAL < 1 || TOTAL > 100) throw new Error('Choose from 1 to 100 tickets.');

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(web, '../..');
if (!existsSync(join(web, '.next/BUILD_ID'))) throw new Error('Run "npm run build" first.');

const DESK_PORT = 4210;
const WEB_PORT = 3200;
const KEY = 'benchmark-integration-key-0123456789';
const FAILURE_RATE = 0.05;
const OUTAGE_MS = 4000;
const LATENCY_MS = 150;
const deskDatabase = `file:${join(mkdtempSync(join(tmpdir(), 'sda-benchmark-')), 'desk.db')}`;

const env = {
  ...process.env,
  SERVICE_DESK_PORT: String(DESK_PORT),
  SERVICE_DESK_API_KEY: 'benchmark-service-desk-key',
  SERVICE_DESK_DATABASE_URL: deskDatabase,
  SERVICE_DESK_DATABASE_AUTH_TOKEN: '',
  SERVICE_DESK_URL: `http://localhost:${DESK_PORT}`,
  APP_DATABASE_URL: `file:${join(mkdtempSync(join(tmpdir(), 'sda-benchmark-')), 'app.db')}`,
  APP_DATABASE_AUTH_TOKEN: '',
  CHAOS_FAILURE_RATE: String(FAILURE_RATE),
  CHAOS_OUTAGE_MS: String(OUTAGE_MS),
  CHAOS_LATENCY_MS: String(LATENCY_MS),
  LLM_PROVIDER: 'none',
  LLM_FALLBACK_PROVIDER: 'none',
  WORKSPACE_INTEGRATION_KEY: KEY,
  WORKSPACE_RATE_LIMIT_PER_MINUTE: '0',
};

/** The retry policy is the real one, read from the Apps Script code. */
const policy = loadGs<{
  MAX_ATTEMPTS: number;
  shouldRetry(http: number): boolean;
  retryDelayMs(attempt: number, retryAfter: string | null): number;
}>(['src/Mapping.gs'], ['MAX_ATTEMPTS', 'shouldRetry', 'retryDelayMs']);

const PEOPLE = ['ana.souza', 'bruno.tavares', 'carla.mendes', 'diego.ramos', 'elisa.prado'];
/** Different problems, because the service desk refuses a nearly identical ticket from the same person. */
const PROBLEMS = [
  'Printer on the third floor jams',
  'Webcam shows a black image',
  'Headset microphone is muted',
  'Docking station does not charge',
  'Projector flickers during presentations',
  'Badge reader rejects my card',
  'Calendar invitations arrive twice',
  'Spreadsheet macro stopped working',
  'Browser extension was blocked',
  'Antivirus quarantined an installer',
  'Shared mailbox disappeared',
  'Meeting room tablet is frozen',
  'Keyboard types wrong characters',
  'Backup drive is not recognized',
  'Digital certificate expired',
  'Scanner sends blurry files',
  'Phone extension has no dial tone',
  'Database report times out',
  'Wireless mouse disconnects',
  'License for the design tool ended',
];
const ticketNumber = (i: number) => ({
  email: `${PEOPLE[i % PEOPLE.length]}@example.com`,
  type: 'INC',
  category: 'other',
  title: PROBLEMS[Math.floor(i / PEOPLE.length)]!,
  description: `${PROBLEMS[Math.floor(i / PEOPLE.length)]}. Benchmark ticket ${i + 1}.`,
  impact: i % 10 === 0 ? 'team' : 'individual',
  blocksWork: i % 10 === 0,
  hasWorkaround: i % 10 !== 0,
  sameDayCommitment: false,
});

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

interface Sent {
  readonly http: number;
  readonly ticketId: string | undefined;
  readonly attempts: number;
  /** From the first attempt to the final answer, waits included: what the employee notices. */
  readonly totalMs: number;
}

async function send(i: number): Promise<Sent> {
  const startedAt = performance.now();
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`http://localhost:${WEB_PORT}/api/integrations/workspace/tickets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-integration-key': KEY, 'idempotency-key': `benchmark-${i}` },
      body: JSON.stringify(ticketNumber(i)),
    }).catch(() => null);
    const http = response?.status ?? 0;
    const body = (await response?.json().catch(() => null)) as { ticketId?: string } | null | undefined;
    if (!policy.shouldRetry(http) || attempt === policy.MAX_ATTEMPTS) {
      return { http, ticketId: body?.ticketId, attempts: attempt, totalMs: performance.now() - startedAt };
    }
    await wait(policy.retryDelayMs(attempt, response?.headers.get('retry-after') ?? null));
  }
}

async function countTickets(): Promise<number> {
  const db = createClient({ url: deskDatabase });
  const { rows } = await db.execute('SELECT COUNT(*) AS n FROM tickets');
  db.close();
  return Number(rows[0]!['n']);
}

async function untilReady(url: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (
      await fetch(url).then(
        () => true,
        () => false,
      )
    )
      return;
    await wait(500);
  }
  throw new Error(`${url} did not start.`);
}

const percentile = (sorted: readonly number[], p: number) => sorted[Math.ceil((p / 100) * sorted.length) - 1]!;
const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

const children: ChildProcess[] = [];
let deskRequests = 0;
let deskUnavailable = 0;
try {
  const desk = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: join(root, 'services/service-desk'),
    env,
  });
  // The service desk logs one "--> POST /tickets 200 3ms" line per answer (with color codes in some terminals).
  // Only the ticket routes count: they are the ones that go down in the simulation.
  desk.stdout.on('data', (chunk: Buffer) => {
    for (const line of chunk
      .toString()
      .split('\n')
      .filter((l) => /^--> \w+ \/tickets/.test(l))) {
      deskRequests++;
      if (/\b503\b/.test(line.replace(/\u001b\[\d+m/g, ' '))) deskUnavailable++;
    }
  });
  desk.stderr.pipe(process.stderr);
  const next = createRequire(import.meta.url).resolve('next/dist/bin/next');
  const app = spawn(process.execPath, [next, 'start', '--port', String(WEB_PORT)], { cwd: web, env, stdio: 'ignore' });
  children.push(desk, app);
  await Promise.all([
    untilReady(`http://localhost:${DESK_PORT}/health`),
    untilReady(`http://localhost:${WEB_PORT}/login`),
  ]);

  const before = await countTickets();
  deskRequests = deskUnavailable = 0;
  const first: Sent[] = [];
  for (let i = 0; i < TOTAL; i++) first.push(await send(i));
  const outages = { requests: deskRequests, unavailable: deskUnavailable };

  // Second pass, same keys: what happens when the ticket was created but the answer got lost on the way.
  const second: Sent[] = [];
  for (let i = 0; i < TOTAL; i++) second.push(await send(i));

  const opened = first.filter((r) => r.http === 201);
  const openedAtTheEnd = new Set([...first, ...second].flatMap((r) => (r.http === 201 ? [r.ticketId] : [])));
  const changedNumber = second.filter((r, i) => {
    const original = first[i]!;
    return r.http === 201 && original.http === 201 && r.ticketId !== original.ticketId;
  });
  const created = (await countTickets()) - before;
  const times = opened.map((r) => r.totalMs).sort((a, b) => a - b);
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());

  const report = `# Google Workspace integration benchmark (${day})

Generated by \`npm run benchmark:workspace -- ${TOTAL}\` (${'`apps/web/scripts/workspace-benchmark.ts`'}). Do not edit by hand.

## Environment

- Node ${process.version}, ${process.platform} ${process.arch}, ${cpus().length} CPUs. Everything on the same machine, so there is no internet latency.
- Production build of the app, real HTTP, temporary SQLite databases.
- Ticket routes of the service desk failing on purpose: each request has a ${FAILURE_RATE * 100}% chance of starting a ${OUTAGE_MS / 1000} s outage, plus up to ${LATENCY_MS} ms of latency.
- One ticket at a time, with the retry policy of the Apps Script (up to ${policy.MAX_ATTEMPTS} attempts).

## Results

| Measurement | Value |
|---|---|
| Tickets sent | ${TOTAL} |
| Opened | ${opened.length} (${((opened.length / TOTAL) * 100).toFixed(0)}%) |
| Requests to the ticket routes refused by an outage (503) | ${outages.unavailable} of ${outages.requests} |
| Tickets that needed more than one attempt by the script | ${first.filter((r) => r.attempts > 1).length} |
| Time until the answer, p50 | ${times.length ? seconds(percentile(times, 50)) : '-'} |
| Time until the answer, p95 | ${times.length ? seconds(percentile(times, 95)) : '-'} |
| Time until the answer, maximum | ${times.length ? seconds(times.at(-1)!) : '-'} |

Then every ticket was sent again with the same \`Idempotency-Key\`, as if the first answer had been lost:

| Measurement | Value |
|---|---|
| Sent again | ${TOTAL} |
| Got a different ticket number | ${changedNumber.length} |
| Rows created in the database | ${created} |
| Distinct tickets confirmed to the script | ${openedAtTheEnd.size} |
| Duplicate tickets | ${created - openedAtTheEnd.size} |

The outages are random, so the times change a little on every run.
`;
  const file = join(root, `docs/benchmarks/workspace-${day}.md`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, report);
  console.log(report);
  console.log(`Saved to ${file}`);
  if (created !== openedAtTheEnd.size || changedNumber.length > 0) process.exitCode = 1;
} finally {
  for (const child of children) child.kill();
}
