import { normalizeText } from '@sda/domain';
import type { TicketNumbers } from '@sda/ticket-desk';
import { wantsAnalyst } from './analyst-request';
import type { AgentContext, AgentEmitter, AgentReply, AgentResponder } from './types';

/** "Talk to an analyst", "I want to speak to a person"… (explicit, short request). */
const EXPLICIT_ANALYST =
  /^(i want to |i need to |i would like to |i d like to |can i |could i |please )?(talk|speak) (to|with) (an? |the |a real )?(analyst|agent|human|person|someone)\b/;
const EXPLICIT_ANALYST_PT =
  /^(?:(?:eu )?(?:quero|queria|preciso|gostaria de|posso|por favor) )?(?:falar|conversar) com (?:(?:um|uma|o|a) )?(?:analista|atendente|tecnico|humano|pessoa|alguem)\b/;

/**
 * AI-free shortcuts for unambiguous requests: answered by rules (instant, zero cost
 * and they work even when the AI is down). Everything else goes to the agent.
 */
export class RoutedResponder implements AgentResponder {
  readonly name: string;

  constructor(
    private readonly rules: AgentResponder,
    private readonly ai: AgentResponder,
    private readonly numbers: TicketNumbers,
  ) {
    this.name = ai.name;
  }

  /** Asked for an analyst, chose a ticket from the list or wrote "INC-20311: new information". */
  usesRules(text: string): boolean {
    const t = text.trim();
    return (
      ((EXPLICIT_ANALYST.test(normalizeText(t)) || EXPLICIT_ANALYST_PT.test(normalizeText(t))) && wantsAnalyst(t)) ||
      this.numbers.isSelection(t) ||
      this.numbers.readComment(t) !== null
    );
  }

  respond(ctx: AgentContext, emit?: AgentEmitter): Promise<AgentReply> {
    return this.usesRules(ctx.text) ? this.rules.respond(ctx, emit) : this.ai.respond(ctx, emit);
  }
}
