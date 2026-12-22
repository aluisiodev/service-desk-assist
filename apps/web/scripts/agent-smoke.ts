/**
 * Checks the agent with the real AI providers (uses the keys in .env).
 *
 *   npm run agent:smoke            → tests every provider configured in .env
 *   npm run agent:smoke -- groq    → tests a single provider
 *
 * Runs the service desk in memory (sample data, without touching your databases) and
 * chats as Ana in a few common scenarios. For each reply, it shows who answered, the
 * actions, the decision, the time and the tokens. Keys are never displayed.
 */
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, openDatabase, seed } from '@sda/service-desk';
import { createServiceDeskClient } from '@sda/service-desk-client';
import type { ChatMessage } from '../src/lib/chat';
import { LlmResponder } from '../src/server/agent/llm/llm-responder';
import { LLM_PROVIDERS, llmSettingsFrom, providerOptions, type LlmProvider } from '../src/server/agent/llm/providers';
import type { ServiceDeskAccess } from '../src/server/agent/types';
import type { SessionUser } from '../src/server/auth/sessions';
import { ConversationRepository } from '../src/server/conversations/repository';
import { ConversationService } from '../src/server/conversations/service';
import { openAppDatabase } from '../src/server/db/open';
import { DraftRepository } from '../src/server/drafts/repository';
import { DraftService } from '../src/server/drafts/service';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

const ANA: SessionUser = {
  employeeId: 'emp-ana',
  name: 'Ana Souza',
  email: 'ana.souza@example.com',
  department: 'Finance',
  role: 'employee',
  supportGroup: null,
};

const settings = llmSettingsFrom(process.env);

const SCENARIOS: { title: string; turns: string[]; confirmDraft?: boolean }[] = [
  { title: 'Question answered by the help center', turns: ['What are the service desk hours?'] },
  { title: 'Ticket question without a number', turns: ['What is the status of my ticket?'] },
  {
    title: 'Opening a ticket with confirmation',
    turns: [
      "My laptop hasn't connected to the VPN since yesterday. It shows error 809.",
      'Only me. I have a client meeting at 14:00 and I need the VPN working.',
    ],
    confirmDraft: true,
  },
  { title: 'Non-IT topic', turns: ['How much will I get in meal vouchers this month?'] },
];

async function buildService(ai: NonNullable<ReturnType<typeof providerOptions>>) {
  const dir = mkdtempSync(join(tmpdir(), 'sda-smoke-'));
  const sdDb = await openDatabase(`file:${join(dir, 'sd.db')}`);
  await seed(sdDb, new Date());
  const apiKey = 'smoke-test-key-0123456789';
  const app = createApp({ db: sdDb, apiKey, chaos: { failureRate: 0, outageMs: 0, latencyMs: 0 } });
  const options = {
    baseUrl: 'http://service-desk.local',
    apiKey,
    fetch: ((input, init) => Promise.resolve(app.request(String(input), init))) as typeof fetch,
  };
  const client = createServiceDeskClient(options);
  const serviceDesk: ServiceDeskAccess = {
    forActor: (id, o) =>
      createServiceDeskClient({ ...options, ...(o?.onRetry ? { onRetry: o.onRetry } : {}) }).forActor(id, {
        viaAgent: true,
      }),
    searchArticles: (q, limit) => client.searchArticles(q, limit),
  };
  const appDb = await openAppDatabase(`file:${join(dir, 'app.db')}`);
  const repo = new ConversationRepository(appDb);
  const drafts = new DraftService(new DraftRepository(appDb), repo);
  const responder = new LlmResponder({ ...ai, deps: { serviceDesk, drafts } });
  return new ConversationService({ repo, responder, serviceDesk, drafts, log: () => {} });
}

const printed = new Set<string>();

function show(m: ChatMessage) {
  if (printed.has(m.id)) {
    // Message already shown whose card changed (e.g. confirmed draft).
    for (const b of m.blocks) {
      if (b.type === 'ticket_draft') {
        console.log(
          `     ↻ card updated: draft ${b.draft.id} · ${b.draft.status}${b.draft.ticketId ? ` → ${b.draft.ticketId}` : ''}`,
        );
      }
    }
    return;
  }
  printed.add(m.id);
  if (m.role === 'employee') return console.log(`\n  👤 Ana: ${m.text}`);
  if (m.role === 'system') return console.log(`  ⚙  ${m.text}`);
  const t = m.trace;
  console.log(`  🤖 Service-desk assist: ${m.text.replace(/\n+/g, ' ')}`);
  if (t) {
    for (const s of t.steps)
      console.log(`     ${s.status === 'error' ? '✗' : '✓'} ${s.label}${s.detail ? ` — ${s.detail}` : ''}`);
    const conf = t.confidence !== undefined ? `${Math.round(t.confidence * 100)}%` : '—';
    console.log(
      `     · intent: ${t.intent ?? '—'} | confidence: ${conf} | ${t.engine} | ${((t.durationMs ?? 0) / 1000).toFixed(1)} s | ${t.tokens ?? '?'} tokens`,
    );
    if (t.reasoning) console.log(`     · why: ${t.reasoning}`);
  }
  for (const b of m.blocks) {
    if (b.type === 'ticket_draft') {
      const d = b.draft;
      const extra =
        d.kind === 'create'
          ? ` ${d.data.priority} priority, ${d.data.category}, "${d.data.title}"`
          : ` ${d.kind} ${d.data.ticketId}`;
      console.log(`     [draft ${d.id} · ${d.status}${d.ticketId ? ` → ${d.ticketId}` : ''}]${extra}`);
    } else if (b.type === 'ticket_card')
      console.log(`     [card ${b.ticket.id}${b.ticket.overdue ? ' · overdue' : ''}]`);
    else if (b.type === 'ticket_list') console.log(`     [list: ${b.tickets.map((x) => x.id).join(', ')}]`);
    else if (b.type === 'article') console.log(`     [article: ${b.title}]`);
    else if (b.type === 'quick_replies') console.log(`     [options: ${b.options.map((o) => o.label).join(' | ')}]`);
  }
}

async function run(provider: LlmProvider) {
  const options = providerOptions(provider, settings);
  console.log(`\n══════ ${options?.name ?? provider} ══════`);
  if (!options) {
    console.log('  (skipped: not configured in .env)');
    return { provider, ok: 0, failed: 0, skipped: true };
  }
  const service = await buildService(options);
  let ok = 0;
  let failed = 0;
  for (const scenario of SCENARIOS) {
    console.log(`\n▶ ${scenario.title}`);
    await service.startNew(ANA);
    for (const text of scenario.turns) {
      const { messages } = await service.sendEmployeeMessage(ANA, text);
      messages.forEach(show);
      const reply = messages.filter((m) => m.role === 'agent').at(-1);
      if (reply?.trace?.intent === 'error') failed++;
      else ok++;
    }
    if (scenario.confirmDraft) {
      const snapshot = await service.snapshotFor(ANA);
      const draft = snapshot.messages
        .flatMap((m) => m.blocks)
        .find((b) => b.type === 'ticket_draft' && b.draft.status === 'pending');
      if (draft?.type === 'ticket_draft') {
        console.log(`\n  👤 Ana clicks Confirm (${draft.draft.id})`);
        (await service.confirmDraft(ANA, draft.draft.id)).messages.filter((m) => m.role !== 'employee').forEach(show);
      } else {
        console.log('  (the agent did not prepare a draft in this scenario)');
      }
    }
  }
  return { provider, ok, failed, skipped: false };
}

const only = LLM_PROVIDERS.filter((p) => p === process.argv[2]);
const targets = only.length ? only : LLM_PROVIDERS;
const results = [];
for (const t of targets) results.push(await run(t));

console.log('\n══════ Summary ══════');
for (const r of results) {
  console.log(`  ${r.provider}: ${r.skipped ? 'not configured' : `${r.ok} reply(ies) ok, ${r.failed} with errors`}`);
}
process.exit(results.some((r) => r.failed > 0) ? 1 : 0);
