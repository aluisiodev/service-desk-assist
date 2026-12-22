import { normalizeText } from '@sda/domain';
import type { AgentContext, AgentEmitter, AgentReply, AgentResponder } from './types';

/** "Talk to an analyst", "I want to speak to a person"… (explicit, short request). */
const EXPLICIT_ANALYST =
  /^(i want to |i need to |i would like to |i d like to |can i |could i |please )?(talk|speak) (to|with) (an? |the |a real )?(analyst|agent|human|person|someone)\b/;
/** Selection from the ticket list: "INC-20311 · Laptop slow…". */
const TICKET_SELECTION = /^(INC|REQ)-\d+ · /;
/** "INC-20311: new information". */
const COMMENT_FORMAT = /^\s*(INC|REQ)[\s-]?\d{3,}\s*[:\-–]\s*.{10,}$/is;

/**
 * AI-free shortcuts for unambiguous requests: answered by rules (instant, zero cost
 * and they work even when the AI is down). Everything else goes to the agent.
 */
export class RoutedResponder implements AgentResponder {
  readonly name: string;

  constructor(
    private readonly rules: AgentResponder,
    private readonly ai: AgentResponder,
  ) {
    this.name = ai.name;
  }

  static usesRules(text: string): boolean {
    const t = text.trim();
    return EXPLICIT_ANALYST.test(normalizeText(t)) || TICKET_SELECTION.test(t) || COMMENT_FORMAT.test(t);
  }

  respond(ctx: AgentContext, emit?: AgentEmitter): Promise<AgentReply> {
    return RoutedResponder.usesRules(ctx.text) ? this.rules.respond(ctx, emit) : this.ai.respond(ctx, emit);
  }
}
