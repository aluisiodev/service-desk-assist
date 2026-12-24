import { HANDOFF_REASON_LABELS, HandoffReasonSchema } from '@sda/domain';
import type { Client } from '@libsql/client';

/** What the assistant did in a period, and what it cost. Only numbers: nothing people wrote. */
export interface UsageReport {
  readonly people: number;
  readonly conversations: number;
  /** Conversations that reached an analyst, by reason (the last one of each conversation). */
  readonly handoffs: Readonly<Record<string, number>>;
  /** Drafts by what the employee did with them. */
  readonly drafts: { readonly prepared: number; readonly confirmed: number; readonly cancelled: number };
  readonly answers: readonly AnswersOf[];
  /** Replies of the AI that went back to it, or lost a sentence, because of a false claim. */
  readonly corrected: number;
}

export interface AnswersOf {
  readonly engine: string;
  readonly replies: number;
  readonly tokens: number;
  readonly medianMs: number | null;
  /** 95 out of 100 replies took this or less. */
  readonly p95Ms: number | null;
}

const percentile = (sorted: readonly number[], p: number): number | null =>
  sorted.length === 0 ? null : sorted[Math.ceil(sorted.length * p) - 1]!;

/** Conversations started since `since`. What retention already deleted is not counted. */
export async function usageSince(db: Client, since: Date): Promise<UsageReport> {
  const from = since.toISOString();
  const all = async (sql: string) => (await db.execute({ sql, args: [from] })).rows;

  const [totals] = await all(
    'SELECT COUNT(*) AS conversations, COUNT(DISTINCT employee_id) AS people FROM conversations WHERE created_at >= ?',
  );
  const reasons = await all(
    'SELECT handoff_reason AS reason, COUNT(*) AS n FROM conversations WHERE created_at >= ? AND handoff_at IS NOT NULL GROUP BY 1 ORDER BY 2 DESC',
  );
  const drafts = await all(
    'SELECT d.status, COUNT(*) AS n FROM ticket_drafts d JOIN conversations c ON c.id = d.conversation_id WHERE c.created_at >= ? GROUP BY 1',
  );
  const replies = await all(
    `SELECT json_extract(m.trace, '$.engine') AS engine, json_extract(m.trace, '$.tokens') AS tokens,
            json_extract(m.trace, '$.durationMs') AS ms, json_array_length(m.trace, '$.refusedClaims') AS refused
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.created_at >= ? AND m.role = 'agent' AND m.trace IS NOT NULL`,
  );

  const engines = new Map<string, { tokens: number; ms: number[]; replies: number }>();
  for (const r of replies) {
    const name = String(r.engine);
    const e = engines.get(name) ?? { tokens: 0, ms: [], replies: 0 };
    e.replies++;
    e.tokens += Number(r.tokens ?? 0);
    if (r.ms !== null) e.ms.push(Number(r.ms));
    engines.set(name, e);
  }
  const draftsWith = (status: string) => Number(drafts.find((d) => d.status === status)?.n ?? 0);
  return {
    people: Number(totals!.people),
    conversations: Number(totals!.conversations),
    handoffs: Object.fromEntries(
      reasons.map((r) => {
        const reason = HandoffReasonSchema.safeParse(r.reason);
        return [reason.success ? HANDOFF_REASON_LABELS[reason.data] : 'Other', Number(r.n)];
      }),
    ),
    drafts: {
      prepared: drafts.reduce((n, d) => n + Number(d.n), 0),
      confirmed: draftsWith('confirmed'),
      cancelled: draftsWith('cancelled'),
    },
    answers: [...engines]
      .map(([engine, e]) => {
        const ms = e.ms.sort((a, b) => a - b);
        return {
          engine,
          replies: e.replies,
          tokens: e.tokens,
          medianMs: percentile(ms, 0.5),
          p95Ms: percentile(ms, 0.95),
        };
      })
      .sort((a, b) => b.replies - a.replies),
    corrected: replies.filter((r) => Number(r.refused ?? 0) > 0).length,
  };
}

const count = (n: number) => n.toLocaleString('en-US');
const share = (n: number, total: number) => (total === 0 ? '' : ` (${Math.round((100 * n) / total)}%)`);
const seconds = (ms: number | null) => (ms === null ? '—' : `${(ms / 1000).toFixed(1)} s`);

export function describeUsage(u: UsageReport): string {
  if (u.conversations === 0) return 'No conversations in this period.';
  const handoffs = Object.values(u.handoffs).reduce((a, b) => a + b, 0);
  const tokens = u.answers.reduce((n, a) => n + a.tokens, 0);
  return [
    `Conversations: ${count(u.conversations)}, from ${count(u.people)} ${u.people === 1 ? 'person' : 'people'}`,
    `  went to an analyst: ${count(handoffs)}${share(handoffs, u.conversations)}`,
    ...Object.entries(u.handoffs).map(([reason, n]) => `    ${reason}: ${count(n)}`),
    `Drafts: ${count(u.drafts.prepared)} prepared, ${count(u.drafts.confirmed)} confirmed, ${count(u.drafts.cancelled)} canceled`,
    'Replies, by who answered:',
    ...u.answers.map(
      (a) =>
        `  ${a.engine}: ${count(a.replies)} · half in up to ${seconds(a.medianMs)}, 95% in up to ${seconds(a.p95Ms)} · ${count(a.tokens)} tokens`,
    ),
    `  corrected by the check of the text: ${count(u.corrected)}`,
    `Tokens: ${count(tokens)}, ${count(Math.round(tokens / u.conversations))} per conversation. Your AI provider has the price.`,
  ].join('\n');
}
