import type { ArticleHit, TicketView } from '@sda/domain';
import type { ActorTicketDesk } from '@sda/ticket-desk';
import type { AgentStep, DraftView } from '../../../lib/chat';
import type { DraftService } from '../../drafts/service';
import type { FalseClaim } from './claims';
import type { AgentContext, AgentEmitter, HandoffRequest, ServiceDeskAccess } from '../types';

/** Final answer the model delivers through the `reply` tool. */
export interface FinalAnswer {
  readonly message: string;
  readonly intent: string;
  readonly understood: string;
  readonly confidence: number;
  readonly reasoning: string;
  readonly showTickets: readonly string[];
  readonly showArticle: string | undefined;
  readonly question: string | undefined;
  readonly options: readonly string[];
}

export interface TurnDeps {
  readonly serviceDesk: ServiceDeskAccess;
  readonly drafts: DraftService;
}

/**
 * State of one agent turn (one employee message → one reply).
 * The tools record here what they did; the code builds the cards from this data (never
 * from the model's text), so the model cannot make up tickets or show someone else's
 * data.
 */
export class TurnState {
  readonly steps: AgentStep[] = [];
  readonly tickets = new Map<string, TicketView>();
  readonly articles = new Map<string, ArticleHit>();
  /** What the tools answered, as the model read it: where a number or a deadline can come from. */
  readonly evidence: string[] = [];
  readonly sd: ActorTicketDesk;
  draft: DraftView | null = null;
  handoff: HandoffRequest | null = null;
  final: FinalAnswer | null = null;
  /** The reply sent back to the model because of a false claim: it has one chance to correct it. */
  refused: FinalAnswer | null = null;

  constructor(
    readonly ctx: AgentContext,
    readonly deps: TurnDeps,
    private readonly emit?: AgentEmitter,
    /** What the model wrote with nothing behind it, in every attempt: for the record and the evals. */
    readonly refusedClaims: FalseClaim[] = [],
  ) {
    this.sd = deps.serviceDesk.forActor(ctx.user.employeeId, {
      onRetry: (info) =>
        this.step({
          label: 'ticket system unstable, tried again',
          detail: `${info.reason} on ${info.method} ${info.path}`,
          status: 'error',
        }),
    });
  }

  step(step: AgentStep): void {
    this.steps.push(step);
    this.emit?.({ type: 'step', step });
  }

  recordClaims(claims: readonly FalseClaim[], label: string): void {
    this.refusedClaims.push(...claims);
    const excerpts = claims.map((c) => `"${c.excerpt}"`).join(', ');
    this.step({ label, detail: `The system has no record of: ${excerpts}.`, status: 'error' });
  }

  remember(tickets: readonly TicketView[]): void {
    for (const t of tickets) this.tickets.set(t.id, t);
  }
}
