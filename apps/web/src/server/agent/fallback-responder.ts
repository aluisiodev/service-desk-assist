import type { AgentStep } from '../../lib/chat';
import {
  ResponderUnavailableError,
  type AgentContext,
  type AgentEmitter,
  type AgentReply,
  type AgentResponder,
} from './types';

/**
 * Fallback chain: tries each responder in order (e.g. Gemini → Groq → basic mode).
 * A provider failure moves on to the next one and is recorded under "why?".
 */
export class FallbackResponder implements AgentResponder {
  readonly name: string;

  constructor(
    private readonly chain: readonly AgentResponder[],
    private readonly log: (message: string) => void = (m) => console.warn(`[agent] ${m}`),
  ) {
    if (chain.length === 0) throw new Error('The responder chain is empty');
    this.name = chain[0]!.name;
  }

  async respond(ctx: AgentContext, emit?: AgentEmitter): Promise<AgentReply> {
    const notes: AgentStep[] = [];
    for (let i = 0; i < this.chain.length; i++) {
      const responder = this.chain[i]!;
      const isLast = i === this.chain.length - 1;
      try {
        const reply = await responder.respond(ctx, emit);
        if (notes.length === 0) return reply;
        return {
          ...reply,
          messages: reply.messages.map((m) => ({ ...m, trace: { ...m.trace, steps: [...notes, ...m.trace.steps] } })),
        };
      } catch (err) {
        if (isLast || !(err instanceof ResponderUnavailableError)) throw err;
        const next = this.chain[i + 1]!;
        const note: AgentStep = {
          label: `${responder.name} unavailable, used ${next.name}`,
          detail: err.message,
          status: 'error',
        };
        notes.push(note);
        emit?.({ type: 'step', step: note });
        this.log(`${responder.name} failed (${err.message}); trying ${next.name}`);
      }
    }
    throw new Error('unreachable');
  }
}
