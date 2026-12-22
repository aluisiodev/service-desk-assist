import type { AiBudget } from '../limits/ai-budget';
import type { AgentContext, AgentEmitter, AgentReply, AgentResponder } from './types';

/**
 * Uses the AI while there is quota for the day; after that, replies in basic mode instead
 * of blocking the employee. The switch shows up under "why?".
 */
export class BudgetedResponder implements AgentResponder {
  readonly name: string;

  constructor(
    private readonly ai: AgentResponder,
    private readonly fallback: AgentResponder,
    private readonly budget: AiBudget,
  ) {
    this.name = ai.name;
  }

  async respond(ctx: AgentContext, emit?: AgentEmitter): Promise<AgentReply> {
    if (await this.budget.tryConsume()) return this.ai.respond(ctx, emit);

    const note = {
      label: 'daily AI quota reached, replied in basic mode',
      detail: `Limit of ${this.budget.dailyLimit} AI replies per day (AI_DAILY_CALL_LIMIT).`,
      status: 'error' as const,
    };
    emit?.({ type: 'step', step: note });
    const reply = await this.fallback.respond(ctx, emit);
    return {
      ...reply,
      messages: reply.messages.map((m) => ({ ...m, trace: { ...m.trace, steps: [note, ...m.trace.steps] } })),
    };
  }
}
