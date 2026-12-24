import type { AgentStep } from '../../lib/chat';
import { logger, type Logger } from '../log';
import {
  ResponderUnavailableError,
  type AgentContext,
  type AgentEmitter,
  type AgentReply,
  type AgentResponder,
} from './types';

/** The longest an employee waits for the AI, whatever the number of providers and attempts. */
export const AI_TOTAL_TIMEOUT_MS = 60_000;

/**
 * Fallback chain: tries each responder in order (e.g. Gemini → Groq → basic mode).
 * A provider failure moves on to the next one and is recorded under "why?". The time is shared by
 * the whole chain; basic mode, the last one, does not need it.
 */
export class FallbackResponder implements AgentResponder {
  readonly name: string;

  constructor(
    private readonly chain: readonly AgentResponder[],
    private readonly log: Logger = logger('agent'),
    private readonly totalTimeoutMs = AI_TOTAL_TIMEOUT_MS,
  ) {
    if (chain.length === 0) throw new Error('The responder chain is empty');
    this.name = chain[0]!.name;
  }

  async respond(context: AgentContext, emit?: AgentEmitter): Promise<AgentReply> {
    const ctx = { ...context, aiDeadline: Date.now() + this.totalTimeoutMs };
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
        this.log.warn('AI failed, trying the next one', {
          failed: responder.name,
          reason: err.message,
          next: next.name,
        });
      }
    }
    throw new Error('unreachable');
  }
}
