import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BudgetedResponder } from '@/server/agent/budgeted-responder';
import type { AgentContext, AgentReply, AgentResponder } from '@/server/agent/types';
import { openAppDatabase } from '@/server/db/open';
import { AiBudget } from '@/server/limits/ai-budget';
import { RateLimiter } from '@/server/limits/rate-limiter';

const tempDb = () => openAppDatabase(`file:${join(mkdtempSync(join(tmpdir(), 'sda-limits-')), 'app.db')}`);

describe('messages per minute limit', () => {
  it('lets a burst through up to the limit; then waits only for the next token, not the whole minute', () => {
    let now = 0;
    const limiter = new RateLimiter(10, 60_000, () => now);
    for (let i = 0; i < 10; i++) expect(limiter.hit('ana').ok).toBe(true);
    expect(limiter.hit('ana')).toEqual({ ok: false, retryAfterSec: 6 });
    expect(limiter.hit('bruno').ok).toBe(true); // each employee has their own limit

    now = 6_000; // one token came back
    expect(limiter.hit('ana').ok).toBe(true);
    expect(limiter.hit('ana').ok).toBe(false);

    now = 120_000; // after some idle time, the whole burst is back
    for (let i = 0; i < 10; i++) expect(limiter.hit('ana').ok).toBe(true);
  });

  it('0 turns the limit off', () => {
    const limiter = new RateLimiter(0);
    for (let i = 0; i < 100; i++) expect(limiter.hit('ana').ok).toBe(true);
  });
});

describe('daily AI quota', () => {
  it('counts per day, stops at the limit and starts over the next day (São Paulo time)', async () => {
    const db = await tempDb();
    let clock = new Date('2026-10-27T23:00:00-03:00');
    const budget = new AiBudget(db, 2, () => clock);

    expect(await budget.tryConsume()).toBe(true);
    expect(await budget.tryConsume()).toBe(true);
    expect(await budget.tryConsume()).toBe(false);
    expect(await budget.usedToday()).toBe(2);

    clock = new Date('2026-10-28T00:30:00-03:00'); // 03:30 UTC: already another day in São Paulo
    expect(await budget.usedToday()).toBe(0);
    expect(await budget.tryConsume()).toBe(true);
  });

  it('survives restarts: the count lives in the database', async () => {
    const db = await tempDb();
    const clock = () => new Date('2026-10-27T10:00:00-03:00');
    expect(await new AiBudget(db, 1, clock).tryConsume()).toBe(true);
    expect(await new AiBudget(db, 1, clock).tryConsume()).toBe(false);
  });

  it('when the quota runs out, replies in basic mode (without blocking) and explains it under "why?"', async () => {
    const db = await tempDb();
    const budget = new AiBudget(db, 1, () => new Date('2026-10-27T10:00:00-03:00'));
    const fake = (name: string): AgentResponder & { calls: number } => ({
      name,
      calls: 0,
      async respond(): Promise<AgentReply> {
        this.calls++;
        return {
          messages: [{ text: `reply from ${name}`, trace: { engine: name, steps: [], intent: 'question' } as never }],
        };
      },
    });
    const ai = fake('AI');
    const basic = fake('basic');
    const responder = new BudgetedResponder(ai, basic, budget);
    const ctx = {} as AgentContext;

    expect((await responder.respond(ctx)).messages[0]?.text).toBe('reply from AI');
    const steps: string[] = [];
    const second = await responder.respond(ctx, (e) => e.type === 'step' && steps.push(e.step.label));

    expect(second.messages[0]?.text).toBe('reply from basic');
    expect(second.messages[0]?.trace.steps[0]?.label).toMatch(/daily AI quota reached/);
    expect(steps).toEqual(['daily AI quota reached, replied in basic mode']);
    expect([ai.calls, basic.calls]).toEqual([1, 1]);
  });
});
