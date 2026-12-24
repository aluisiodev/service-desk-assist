import { describe, expect, it } from 'vitest';
import type { AgentResponder } from '@/server/agent/types';
import { ConversationService } from '@/server/conversations/service';
import { silentLogger } from '@/server/log';
import { describeUsage, usageSince } from '@/server/usage/report';
import { ANA, createConversationRepo, createServiceDesk, databaseOf, draftsFor, NOW } from './helpers';

const BRUNO = { ...ANA, employeeId: 'emp-bruno', name: 'Bruno', email: 'bruno.carvalho@example.com' };
const DAY = 24 * 60 * 60_000;

describe('usage report', () => {
  it('counts conversations, handoffs, drafts, time and tokens of the period', async () => {
    const repo = await createConversationRepo();
    const { access } = await createServiceDesk();
    const drafts = draftsFor(repo);
    let now = NOW;
    let ms = 0;
    const ai: AgentResponder = {
      name: 'AI',
      respond: ({ text }) =>
        Promise.resolve({
          messages: [
            {
              text: 'ok',
              trace: {
                engine: 'AI (model)',
                steps: [],
                tokens: 1000,
                durationMs: (ms += 1000),
                ...(text === 'lie' ? { refusedClaims: [{ kind: 'false_action' as const, excerpt: 'I did it' }] } : {}),
              },
            },
          ],
          ...(text === 'help' ? { handoff: { reason: 'low_confidence', group: 'N1', summary: 'Not sure' } } : {}),
        }),
    };
    const chat = new ConversationService({
      repo,
      responder: ai,
      serviceDesk: access,
      drafts,
      clock: () => now,
      log: silentLogger,
    });

    await chat.sendEmployeeMessage(BRUNO, 'an old conversation');
    now = new Date(NOW.getTime() + 10 * DAY);
    for (const text of ['one', 'lie', 'three', 'help']) await chat.sendEmployeeMessage(ANA, text);

    const db = databaseOf(repo);
    const report = await usageSince(db, new Date(NOW.getTime() + DAY));
    expect(report).toEqual({
      people: 1,
      conversations: 1,
      handoffs: { 'Agent not confident enough to decide': 1 },
      drafts: { prepared: 0, confirmed: 0, cancelled: 0 },
      answers: [{ engine: 'AI (model)', replies: 4, tokens: 4000, medianMs: 3000, p95Ms: 5000 }],
      corrected: 1,
    });
    const text = describeUsage(report);
    expect(text).toContain('went to an analyst: 1 (100%)');
    expect(text).toContain('AI (model): 4 · half in up to 3.0 s, 95% in up to 5.0 s · 4,000 tokens');
    expect(text).not.toContain('Not sure');

    expect((await usageSince(db, new Date(0))).conversations).toBe(2);
    expect(describeUsage(await usageSince(db, new Date(now.getTime() + DAY)))).toBe('No conversations in this period.');
  });
});
