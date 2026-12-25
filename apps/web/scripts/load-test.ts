/**
 * Load test: how many people can use the app at the same time on one machine.
 *
 *   npm run build && npm run load:test                     → from 50 to 1000 people, about 5 minutes
 *   npm run load:test -- --people 50 --seconds 10          → one quick level
 *   npm run load:test -- --wal                             → same, with the SQLite files in WAL mode
 *
 * It starts the production build and the service desk on their own ports, with temporary SQLite
 * files, no AI (basic mode) and no simulated outages. Your .env, your databases and your ticket
 * system are not touched, and there is no option to point it at another address.
 *
 * Every simulated person does what the screens do: loads the page, checks for news at the same
 * intervals (chat-view.tsx, console-view.tsx) and waits for each answer before the next message.
 * A general load tool would need all of this written as a script anyway: the routes stream the
 * answer, report a failure inside a 200, and need the draft and ticket numbers of earlier answers.
 *
 * The full result goes to docs/benchmarks. docs/load-test.md explains how to read it.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { cpus, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createClient } from '@libsql/client';
import type { Employee } from '@sda/domain';
import { openDatabase, seed } from '@sda/service-desk';
import { ChatStreamEventSchema, type ChatActionResult, type ChatSnapshot } from '../src/lib/chat';
import type { ConsoleSnapshot, EmployeeTickets, Queue } from '../src/lib/console';
import { SessionRepository } from '../src/server/auth/sessions';
import { openAppDatabase } from '../src/server/db/open';
import { percentile, PROBLEMS, untilReady, wait } from './benchmark-kit';

const { values: options } = parseArgs({
  options: {
    people: { type: 'string', default: '50,200,400,600,800,1000' },
    seconds: { type: 'string', default: '30' },
    wal: { type: 'boolean', default: false },
  },
});
const LEVELS = options.people.split(',').map(Number);
const SECONDS = Number(options.seconds);
if (LEVELS.some((n, i) => !Number.isInteger(n) || n < 1 || n > 2000 || n <= (LEVELS[i - 1] ?? 0))) {
  throw new Error('--people takes growing numbers from 1 to 2000, such as 50,100,200.');
}
if (!(SECONDS >= 5 && SECONDS <= 600)) throw new Error('--seconds takes a number from 5 to 600.');

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(web, '../..');
if (!existsSync(join(web, '.next/BUILD_ID'))) throw new Error('Run "npm run build" first.');

// ─── What the simulated people do ───────────────────────────────────────────

/** Before measuring: time for the people of a level to arrive, and for that rush to pass. */
const ARRIVAL_MS = 10_000;
const SETTLE_MS = 5_000;
/** Between an answer and the next message of the same person. */
const THINK_MS = 20_000;
const EMPLOYEES_PER_ANALYST = 20;
/** The analyst reads or writes this long before each step of a case. */
const ANALYST_STEP_MS = 4_000;
const REQUEST_TIMEOUT_MS = 30_000;
/** The same intervals as the screens. */
const POLL = { chat: 8_000, chatWithTeam: 3_000, queue: 5_000, conversation: 3_000, tickets: 30_000 };
/** Each person repeats this list, starting at a different point: the mix is the same in every run. */
const ROUTINE = [
  'list',
  'ticket',
  'question',
  'update',
  'list',
  'ticket',
  'question',
  'form',
  'update',
  'page',
  'analyst',
] as const;
const TICKETS_PER_EMPLOYEE = 5;
const OPEN_PER_EMPLOYEE = 2;

/** A level is fine while every action stays under both. */
const GOOD = { p95Ms: 1_000, errorRate: 0.01 };
/** From here on, a bigger level would only measure the queue. */
const GIVE_UP = { p95Ms: 8_000, errorRate: 0.05 };

const ACTIONS = {
  page: 'Open the chat page',
  consolePage: 'Open the console page',
  poll: 'Chat checks for news',
  list: 'Chat: "status of my tickets"',
  ticket: 'Chat: status of one ticket',
  question: 'Chat: help center question',
  draft: 'Chat: prepare an update',
  confirm: 'Chat: Confirm (writes to the ticket)',
  analyst: 'Chat: ask for an analyst',
  toAnalyst: 'Chat: message to the analyst',
  newChat: 'Chat: start another conversation',
  form: 'New ticket (form integration)',
  queue: 'Console: queue',
  conversation: 'Console: open conversation',
  tickets: "Console: employee's tickets",
  take: 'Console: take',
  reply: 'Console: reply',
  replyToTicket: 'Console: reply saved to a ticket',
  resolve: 'Console: resolve the ticket',
  close: 'Console: close',
} as const;
type Action = keyof typeof ACTIONS;

// ─── Measuring ──────────────────────────────────────────────────────────────

interface Sample {
  readonly action: Action;
  readonly ms: number;
  readonly error: string | null;
}
let samples: Sample[] = [];
let measuring = false;
/** Writes the app confirmed, to compare with the database at the end. */
const confirmed = { tickets: new Set<string>(), updates: 0 };
let unanswered = 0;

const DESK_PORT = 4310;
const WEB_PORT = 3300;
const BASE = `http://localhost:${WEB_PORT}`;
const INTEGRATION_KEY = 'load-test-integration-key-0123456789';

/** One request, measured until the last byte of the answer. Returns null if it failed. */
async function request<T>(
  action: Action,
  path: string,
  init: RequestInit,
  read: (body: string, status: number) => T,
): Promise<T | null> {
  const startedAt = performance.now();
  let error: string | null = null;
  let result: T | null = null;
  try {
    const res = await fetch(BASE + path, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const body = await res.text();
    if (!res.ok) error = `HTTP ${res.status}`;
    else result = read(body, res.status);
  } catch (err) {
    error = err instanceof Error ? (err.name === 'TimeoutError' ? 'no answer in 30 s' : err.message) : String(err);
    if (init.method === 'POST') unanswered++;
  }
  // Two analysts can pick the same conversation, and the second one is told so: a right answer.
  if (action === 'take' && error === 'HTTP 409') error = null;
  // Requests that began before the measured time still count if they end in it: they are the slow ones.
  if (measuring) samples.push({ action, ms: performance.now() - startedAt, error });
  return result;
}

const json = <T>(body: string) => JSON.parse(body) as T;

/** The last event of the stream says whether it worked, because the status is always 200. */
function lastEvent(body: string): ChatActionResult {
  const event = ChatStreamEventSchema.parse(JSON.parse(body.trim().split('\n').at(-1)!));
  if (event.type === 'done') return event;
  throw new Error(event.type === 'error' ? event.error.code : 'the answer stopped halfway');
}

let running = true;
const background: Promise<void>[] = [];

/** Like the screens: asks again at a fixed interval, whether or not the last answer arrived. */
async function every(ms: () => number, run: () => Promise<unknown>): Promise<void> {
  await wait(Math.random() * ms());
  while (running) {
    background.push(run().then(() => undefined));
    await wait(ms());
  }
}

// ─── The people ─────────────────────────────────────────────────────────────

interface Person {
  readonly index: number;
  readonly employee: Employee;
  readonly headers: Record<string, string>;
}

const ticketIdOf = (person: number, n: number) => `INC-${1_000_000 + person * TICKETS_PER_EMPLOYEE + n}`;
/** The ticket each employee updates and asks about. */
const ROUTINE_TICKET = 1;
const routineTickets = new Set(Array.from({ length: 2000 }, (_, person) => ticketIdOf(person, ROUTINE_TICKET)));
/** Marks a text, to find it in the database. */
const mark = (person: number, n: number) => `(load p${person} n${n})`;

async function employeeDay({ index, employee, headers }: Person): Promise<void> {
  const post = (body?: object) => ({ method: 'POST', headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  let chat: ChatSnapshot['conversation'] | undefined;
  let lastSeq = 0;
  let busy = false;

  const receive = (snapshot: ChatSnapshot | ChatActionResult | null) => {
    if (!snapshot) return;
    if (snapshot.conversation.id !== chat?.id) lastSeq = 0;
    chat = snapshot.conversation;
    lastSeq = Math.max(lastSeq, ...snapshot.messages.map((m) => m.seq));
  };
  const say = async (action: Action, text: string) => {
    const result = await request(action, '/api/chat/messages', post({ text }), lastEvent);
    receive(result);
    return result;
  };
  const poll = async () => {
    if (busy || chat?.status === 'closed') return;
    const where = `?after=${lastSeq}${chat ? `&conversation=${chat.id}` : ''}`;
    receive(await request('poll', `/api/chat${where}`, { headers }, (b) => json<ChatSnapshot>(b)));
  };

  await request('page', '/support', { headers }, () => null);
  void every(() => (chat && chat.status !== 'agent' ? POLL.chatWithTeam : POLL.chat), poll);

  await wait(Math.random() * THINK_MS);
  for (let n = index; running; n++) {
    busy = true;
    if (chat?.status === 'closed') {
      receive(await request('newChat', '/api/chat/new', post(), (b) => json<ChatSnapshot>(b)));
    }
    const step = ROUTINE[n % ROUTINE.length]!;
    if (chat && (chat.status === 'waiting_analyst' || chat.status === 'with_analyst')) {
      await say('toAnalyst', 'Is there any news? It still happens here.');
    } else if (step === 'list') {
      await say('list', 'What is the status of my tickets?');
    } else if (step === 'ticket') {
      await say('ticket', `What is the status of ${ticketIdOf(index, ROUTINE_TICKET)}?`);
    } else if (step === 'question') {
      await say('question', 'How do I connect to the VPN from home?');
    } else if (step === 'page') {
      await request('page', '/support', { headers }, () => null);
    } else if (step === 'analyst') {
      await say('analyst', 'Talk to an analyst');
    } else if (step === 'update') {
      const id = ticketIdOf(index, ROUTINE_TICKET);
      const prepared = await say('draft', `${id}: it happened again today ${mark(index, n)}`);
      const draft = prepared?.messages.flatMap((m) => m.blocks).find((b) => b.type === 'ticket_draft');
      if (draft) {
        const result = await request('confirm', `/api/chat/drafts/${draft.draft.id}/confirm`, post(), (b) => {
          const answer = json<ChatActionResult>(b);
          const card = answer.messages.flatMap((m) => m.blocks).find((x) => x.type === 'ticket_draft');
          if (card?.draft.status !== 'confirmed') throw new Error('not confirmed');
          return answer;
        });
        if (result) confirmed.updates++;
        receive(result);
      }
    } else {
      // Not the last two: those tickets are already open (prepare), and the service desk refuses a duplicate.
      const problem = PROBLEMS[Math.floor(n / ROUTINE.length) % (PROBLEMS.length - OPEN_PER_EMPLOYEE)]!;
      const ticket = {
        email: employee.email,
        type: 'INC',
        category: 'other',
        title: problem,
        description: `${problem}. ${mark(index, n)}`,
        impact: 'individual',
        blocksWork: false,
        hasWorkaround: true,
        sameDayCommitment: false,
      };
      const created = await request(
        'form',
        '/api/integrations/workspace/tickets',
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-integration-key': INTEGRATION_KEY,
            'idempotency-key': `load-${index}-${n}`,
          },
          body: JSON.stringify(ticket),
        },
        (b) => json<{ ticketId: string }>(b),
      );
      if (created) confirmed.tickets.add(created.ticketId);
    }
    busy = false;
    await wait(THINK_MS * (0.5 + Math.random()));
  }
}

async function analystDay({ index, headers }: Person): Promise<void> {
  const post = (body?: object) => ({ method: 'POST', headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  const url = (id: string, rest = '') => `/api/console/conversations/${id}${rest}`;
  let queue: Queue['items'] = [];
  let open: string | null = null;
  let lastSeq = 0;

  const loadConversation = async (id: string) => {
    const snapshot = await request('conversation', url(id, `?after=${lastSeq}`), { headers }, (b) =>
      json<ConsoleSnapshot>(b),
    );
    if (snapshot && open === id) lastSeq = Math.max(lastSeq, ...snapshot.messages.map((m) => m.seq));
  };
  const loadTickets = (id: string) =>
    request('tickets', url(id, '/tickets'), { headers }, (b) => json<EmployeeTickets>(b));

  await request('consolePage', '/console', { headers }, () => null);
  void every(
    () => POLL.queue,
    async () => {
      const loaded = await request('queue', '/api/console/queue', { headers }, (b) => json<Queue>(b));
      if (loaded) queue = loaded.items;
    },
  );
  void every(
    () => POLL.conversation,
    async () => open && (await loadConversation(open)),
  );
  void every(
    () => POLL.tickets,
    async () => open && (await loadTickets(open)),
  );

  while (running) {
    await wait(ANALYST_STEP_MS * (0.5 + Math.random()));
    const waiting = queue.filter((item) => item.status === 'waiting_analyst');
    if (waiting.length === 0) continue;
    const { id } = waiting[index % waiting.length]!;
    queue = queue.filter((item) => item.id !== id);
    open = id;
    lastSeq = 0;
    const [, loaded] = await Promise.all([loadConversation(id), loadTickets(id)]);
    const taken = await request('take', url(id, '/actions/assume'), post(), (b) => json<ConsoleSnapshot>(b));
    if (!taken) continue;

    await wait(ANALYST_STEP_MS);
    // Not the ticket of the employee's routine, which has to stay open.
    const ticket = loaded?.tickets.find(
      (t) => t.status !== 'resolved' && t.status !== 'closed' && !routineTickets.has(t.id),
    );
    const text = `I am looking at it now ${mark(index, Date.now() % 1e9)}`;
    const replied = await request(
      ticket ? 'replyToTicket' : 'reply',
      url(id, '/messages'),
      post({ text, ...(ticket ? { ticketId: ticket.id } : {}) }),
      (b) => {
        const answer = json<{ savedTo: string | null; ticketWarning: string | null }>(b);
        if (answer.ticketWarning) throw new Error('the reply was not saved to the ticket');
        return answer;
      },
    );
    if (replied?.savedTo) confirmed.updates++;
    if (ticket) {
      await wait(ANALYST_STEP_MS);
      await request(
        'resolve',
        url(id, `/tickets/${ticket.id}/resolve`),
        post({ note: 'Solved.', requestId: `load-${id}` }),
        () => null,
      );
    }
    await wait(ANALYST_STEP_MS);
    await request('close', url(id, '/actions/close'), post(), () => null);
  }
}

// ─── Databases ──────────────────────────────────────────────────────────────

/** A directory with everybody of the biggest level, their tickets and their sessions. */
async function prepare(): Promise<Person[]> {
  const desk = await openDatabase(deskDatabase);
  const app = await openAppDatabase(appDatabase);
  if (options.wal) for (const db of [desk, app]) await db.execute('PRAGMA journal_mode = WAL');
  const now = new Date();
  await seed(desk, now);
  const sessions = new SessionRepository(app);
  const max = LEVELS.at(-1)!;
  const people: Person[] = [];
  for (let index = 0; index < max + Math.ceil(max / EMPLOYEES_PER_ANALYST); index++) {
    const analyst = index >= max;
    const employee: Employee = {
      id: `load-${index}`,
      name: `Load Person ${index}`,
      email: `load.${index}@example.com`,
      department: analyst ? 'IT · Service desk' : 'Sales',
      role: analyst ? 'analyst' : 'employee',
      supportGroup: analyst ? (index % 2 ? 'N1' : 'N2') : null,
    };
    const tickets = analyst ? [] : Array.from({ length: TICKETS_PER_EMPLOYEE }, (_, n) => n);
    await desk.batch(
      [
        {
          sql: 'INSERT INTO employees (id, name, email, department, role, support_group) VALUES (?, ?, ?, ?, ?, ?)',
          args: [employee.id, employee.name, employee.email, employee.department, employee.role, employee.supportGroup],
        },
        ...tickets.map((n) => {
          const title = PROBLEMS[PROBLEMS.length - 1 - n]!;
          const opened = new Date(now.getTime() - (n + 1) * 20 * 60 * 60_000).toISOString();
          return {
            sql: `INSERT INTO tickets (id, type, category, title, description, priority, impact, status, requester_id,
                    assigned_group, source, created_at, updated_at, sla_reference_at, resolved_at)
                  VALUES (?, 'INC', 'other', ?, ?, 'medium', 'individual', ?, ?, 'N1', 'portal', ?, ?, ?, ?)`,
            args: [
              ticketIdOf(index, n),
              title,
              `${title}.`,
              n < OPEN_PER_EMPLOYEE ? 'awaiting_analyst' : 'closed',
              employee.id,
              opened,
              opened,
              opened,
              n < OPEN_PER_EMPLOYEE ? null : opened,
            ],
          };
        }),
      ],
      'write',
    );
    const { token } = await sessions.create(employee, { remember: false, now });
    const headers = { cookie: `sda_session=${token}`, 'content-type': 'application/json', origin: BASE };
    people.push({ index, employee, headers });
  }
  journalMode = String((await app.execute('PRAGMA journal_mode')).rows[0]!['journal_mode']);
  desk.close();
  app.close();
  return people;
}

/** What the app confirmed has to be in the database, and only once. */
async function checkWrites() {
  const db = createClient({ url: deskDatabase });
  const number = async (sql: string) => Number(Object.values((await db.execute(sql)).rows[0]!)[0]);
  const created = `FROM tickets WHERE description LIKE '%(load p%'`;
  const updates = `FROM ticket_events WHERE kind = 'comment' AND body LIKE '%(load p%'`;
  const ids = new Set((await db.execute(`SELECT id ${created}`)).rows.map((r) => String(r['id'])));
  const result = {
    ticketsInDatabase: ids.size,
    ticketsMissing: [...confirmed.tickets].filter((id) => !ids.has(id)).length,
    ticketsTwice: await number(`SELECT COUNT(*) - COUNT(DISTINCT description) ${created}`),
    updatesInDatabase: await number(`SELECT COUNT(*) ${updates}`),
    updatesTwice: await number(`SELECT COUNT(*) - COUNT(DISTINCT body) ${updates}`),
  };
  db.close();
  return result;
}

// ─── Processes ──────────────────────────────────────────────────────────────

/** CPU seconds a process has used. Only Linux says it without another program. */
function cpuSeconds(pid: number | undefined): number {
  try {
    // The name of the process, in parentheses, can have spaces.
    const fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)!.split(' ');
    return (Number(fields[11]) + Number(fields[12])) / 100;
  } catch {
    return NaN;
  }
}
const ownCpuSeconds = () => (process.cpuUsage().user + process.cpuUsage().system) / 1e6;

/** Something already on the port would receive the load in place of the test copy. */
const assertFree = (port: number) =>
  new Promise<void>((done, fail) => {
    const probe = createServer();
    probe.once('error', () => fail(new Error(`Port ${port} is in use. Stop what is using it and try again.`)));
    probe.listen(port, () => probe.close(() => done()));
  });

// ─── The test ───────────────────────────────────────────────────────────────

interface Row {
  readonly action: Action;
  readonly count: number;
  readonly errors: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
}
interface Level {
  readonly people: number;
  readonly analysts: number;
  readonly requestsPerSecond: number;
  readonly messagesPerMinute: number;
  readonly all: Omit<Row, 'action'>;
  readonly rows: readonly Row[];
  readonly errors: ReadonlyMap<string, number>;
  readonly cpu: { readonly app: number; readonly desk: number; readonly test: number };
  readonly good: boolean;
}

function summarize(list: readonly Sample[]): Omit<Row, 'action'> {
  const times = list.map((s) => s.ms).sort((a, b) => a - b);
  const [p50, p95, p99] = [50, 95, 99].map((p) => percentile(times, p)) as [number, number, number];
  return { count: list.length, errors: list.filter((s) => s.error).length, p50, p95, p99, max: times.at(-1) ?? NaN };
}

async function measure(people: number, analysts: number): Promise<Level> {
  samples = [];
  const usage = () => [cpuSeconds(app.pid), cpuSeconds(desk.pid), ownCpuSeconds()];
  const before = usage();
  const startedAt = performance.now();
  measuring = true;
  await wait(SECONDS * 1000);
  measuring = false;
  const seconds = (performance.now() - startedAt) / 1000;
  const after = usage();
  const cpu = after.map((v, i) => (v - before[i]!) / seconds) as [number, number, number];

  const rows = (Object.keys(ACTIONS) as Action[])
    .map((action) => ({ action, ...summarize(samples.filter((s) => s.action === action)) }))
    .filter((r) => r.count > 0);
  const errors = new Map<string, number>();
  for (const { action, error } of samples) {
    if (error) errors.set(`${ACTIONS[action]}: ${error}`, (errors.get(`${ACTIONS[action]}: ${error}`) ?? 0) + 1);
  }
  const all = summarize(samples);
  const spoken = samples.filter((s) =>
    ['list', 'ticket', 'question', 'draft', 'analyst', 'toAnalyst'].includes(s.action),
  );
  return {
    people,
    analysts,
    requestsPerSecond: samples.length / seconds,
    messagesPerMinute: (spoken.length / seconds) * 60,
    all,
    rows,
    errors,
    cpu: { app: cpu[0], desk: cpu[1], test: cpu[2] },
    good: rows.every((r) => r.p95 <= GOOD.p95Ms) && all.errors / all.count <= GOOD.errorRate,
  };
}

const ms = (value: number) => (Number.isNaN(value) ? '-' : `${value < 10 ? value.toFixed(1) : Math.round(value)} ms`);
const percent = (value: number) => (Number.isNaN(value) ? '-' : `${Math.round(value * 100)}%`);
const slowest = (level: Level) => level.rows.reduce((a, b) => (b.p95 > a.p95 ? b : a));
const errorRate = ({ all }: Level) => `${all.errors} of ${all.count} (${((all.errors / all.count) * 100).toFixed(2)}%)`;

function reportOf(levels: readonly Level[], writes: Awaited<ReturnType<typeof checkWrites>>, day: string): string {
  const command = `npm run load:test -- --people ${options.people} --seconds ${SECONDS}${options.wal ? ' --wal' : ''}`;
  const detail = (level: Level) => `### ${level.people} employees and ${level.analysts} analysts

| Action | Requests | Errors | p50 | p95 | p99 | Maximum |
|---|---|---|---|---|---|---|
${level.rows
  .map(
    (r) => `| ${ACTIONS[r.action]} | ${r.count} | ${r.errors} | ${[r.p50, r.p95, r.p99, r.max].map(ms).join(' | ')} |`,
  )
  .join('\n')}
${level.errors.size ? `\nErrors:\n\n${[...level.errors].map(([what, n]) => `- ${n} × ${what}`).join('\n')}\n` : ''}`;

  return `# Load test (${day}${options.wal ? ', SQLite in WAL mode' : ''})

Generated by \`${command}\` (\`apps/web/scripts/load-test.ts\`). Do not edit by hand. How to read it: [docs/load-test.md](../load-test.md).

## Environment

- Node ${process.version}, ${process.platform} ${process.arch}, ${cpus().length} CPUs (${cpus()[0]?.model.trim() ?? 'unknown'}), ${Math.round(totalmem() / 2 ** 30)} GB of memory. The simulated people run on the same machine, so there is no internet latency.
- Production build of the app and the sample service desk, one process each.
- Two temporary SQLite files, journal mode \`${journalMode}\`. ${TICKETS_PER_EMPLOYEE} tickets per employee before the start.
- No AI (basic mode) and no simulated outages. Usage limit of the chat at its default (10 messages per minute per person).
- Each level: ${ARRIVAL_MS / 1000} s for people to arrive and ${SETTLE_MS / 1000} s to settle, then ${SECONDS} s measured. The database keeps what the smaller levels wrote.

## Results

A level passes when every action has a p95 of up to ${GOOD.p95Ms / 1000} s and up to ${GOOD.errorRate * 100}% of the requests fail. CPU: 100% is one core in full use, and each process can use little more than one.

| Employees + analysts | Requests/s | Chat messages/min | p50 | p95 | p99 | Slowest action (p95) | Errors | CPU app | CPU service desk | CPU test | Passes |
|---|---|---|---|---|---|---|---|---|---|---|---|
${levels
  .map((l) =>
    [
      '',
      `${l.people} + ${l.analysts}`,
      l.requestsPerSecond.toFixed(1),
      Math.round(l.messagesPerMinute),
      ms(l.all.p50),
      ms(l.all.p95),
      ms(l.all.p99),
      `${ACTIONS[slowest(l).action]} (${ms(slowest(l).p95)})`,
      errorRate(l),
      percent(l.cpu.app),
      percent(l.cpu.desk),
      percent(l.cpu.test),
      l.good ? 'yes' : '**no**',
      '',
    ]
      .join(' | ')
      .trim(),
  )
  .join('\n')}

## Were the writes right?

Compared with the database at the end of the test:

| Measurement | Value |
|---|---|
| New tickets confirmed by the app | ${confirmed.tickets.size} |
| New tickets in the database | ${writes.ticketsInDatabase} |
| Confirmed, but not in the database | ${writes.ticketsMissing} |
| Opened twice | ${writes.ticketsTwice} |
| Ticket updates confirmed by the app | ${confirmed.updates} |
| Ticket updates in the database | ${writes.updatesInDatabase} |
| Saved twice | ${writes.updatesTwice} |
| Writes with no answer (they may or may not be in the database) | ${unanswered} |

## Each level

${levels.map(detail).join('\n')}`;
}

const folder = mkdtempSync(join(tmpdir(), 'sda-load-'));
const deskDatabase = `file:${join(folder, 'desk.db')}`;
const appDatabase = `file:${join(folder, 'app.db')}`;
let journalMode = '';

// Everything that could reach something real is set here, so a .env in the project does not matter.
const env = {
  ...process.env,
  NODE_ENV: 'production' as const,
  SERVICE_DESK_PORT: String(DESK_PORT),
  SERVICE_DESK_API_KEY: 'load-test-service-desk-key',
  SERVICE_DESK_DATABASE_URL: deskDatabase,
  SERVICE_DESK_DATABASE_AUTH_TOKEN: '',
  SERVICE_DESK_PEOPLE: '',
  SERVICE_DESK_URL: `http://localhost:${DESK_PORT}`,
  TICKET_SYSTEM: 'builtin',
  SIGN_IN: 'demo',
  APP_DATABASE_URL: appDatabase,
  APP_DATABASE_AUTH_TOKEN: '',
  CHAOS_FAILURE_RATE: '0',
  CHAOS_LATENCY_MS: '0',
  LLM_PROVIDER: 'none',
  LLM_FALLBACK_PROVIDER: 'none',
  CHAT_RATE_LIMIT_PER_MINUTE: '10',
  WORKSPACE_INTEGRATION_KEY: INTEGRATION_KEY,
  // The limit is for one script of one company, and here it is everybody's form.
  WORKSPACE_RATE_LIMIT_PER_MINUTE: '0',
};

const children: ChildProcess[] = [];
const start = (name: string, args: string[], cwd: string): ChildProcess => {
  const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = createWriteStream(join(folder, `${name}.log`));
  child.stdout!.pipe(log);
  child.stderr!.pipe(log);
  children.push(child);
  return child;
};

let desk: ChildProcess;
let app: ChildProcess;
let keepFolder = true;
try {
  await Promise.all([assertFree(DESK_PORT), assertFree(WEB_PORT)]);
  console.log('Preparing the databases…');
  const people = await prepare();
  const employees = people.filter((p) => p.employee.role === 'employee');
  const analysts = people.filter((p) => p.employee.role === 'analyst');

  desk = start('service-desk', ['--import', 'tsx', 'src/server.ts'], join(root, 'services/service-desk'));
  const next = createRequire(import.meta.url).resolve('next/dist/bin/next');
  app = start('app', [next, 'start', '--port', String(WEB_PORT)], web);
  await Promise.all([untilReady(`http://localhost:${DESK_PORT}/health`), untilReady(`${BASE}/api/health`)]);

  const levels: Level[] = [];
  const days: Promise<void>[] = [];
  let present = { employees: 0, analysts: 0 };
  for (const count of LEVELS) {
    const wanted = { employees: count, analysts: Math.ceil(count / EMPLOYEES_PER_ANALYST) };
    const arriving = [
      ...employees.slice(present.employees, wanted.employees).map((p) => () => employeeDay(p)),
      ...analysts.slice(present.analysts, wanted.analysts).map((p) => () => analystDay(p)),
    ];
    present = wanted;
    for (const day of arriving) days.push(wait(Math.random() * ARRIVAL_MS).then(day));
    await wait(ARRIVAL_MS + SETTLE_MS);
    const level = await measure(wanted.employees, wanted.analysts);
    levels.push(level);
    console.log(
      `${level.people} + ${level.analysts}: ${level.requestsPerSecond.toFixed(1)} requests/s, p95 ${ms(level.all.p95)}, ` +
        `slowest ${ACTIONS[slowest(level).action]} ${ms(slowest(level).p95)}, errors ${errorRate(level)}, ` +
        `CPU app ${percent(level.cpu.app)}, service desk ${percent(level.cpu.desk)} → ${level.good ? 'passes' : 'does NOT pass'}`,
    );
    if (level.all.p95 > GIVE_UP.p95Ms || level.all.errors / level.all.count > GIVE_UP.errorRate) break;
  }

  console.log('Waiting for the last answers…');
  running = false;
  await Promise.all(days);
  await Promise.all(background);

  const writes = await checkWrites();
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const report = reportOf(levels, writes, day);
  const file = join(root, `docs/benchmarks/load-${day}${options.wal ? '-wal' : ''}.md`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, report);
  console.log(`\n${report}\nSaved to ${file}`);
  if (writes.ticketsMissing + writes.ticketsTwice + writes.updatesTwice > 0) process.exitCode = 1;
  keepFolder = false;
} finally {
  for (const child of children) child.kill();
  if (keepFolder) console.error(`The logs and the databases of this run are in ${folder}`);
  else {
    await Promise.all(children.map((c) => c.exitCode ?? c.signalCode ?? new Promise((done) => c.once('exit', done))));
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
