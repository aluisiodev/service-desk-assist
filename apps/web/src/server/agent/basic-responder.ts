import { normalizeText, PRIORITY_LABELS, TICKET_STATUS_LABELS, type SupportGroup, type TicketView } from '@sda/domain';
import { ServiceDeskError, type RetryInfo } from '@sda/ticket-desk';
import type { AgentStep, AgentTrace, MessageBlock, QuickReply } from '../../lib/chat';
import { toTicketSummary } from './ticket-summary';
import type { AgentContext, AgentReply, AgentResponder, HandoffRequest, ServiceDeskAccess } from './types';

export const BASIC_ENGINE = 'service desk rules (no AI)';

const WANTS_ANALYST = /\b(analyst|human|real person|(talk|speak) (to|with) (someone|an? (person|agent)))\b/;
const ASKS_STATUS = /\b(status|my tickets?|open tickets?|progress|any update)\b/;
const HOW_TO_COMMENT = /\b(how (do|can) i add|add (some |more )?info(rmation)?)\b/;
const WANTS_NEW_TICKET = /\b(open|create|register|log|submit|new)\b.{0,12}\bticket\b/;
/** Only thanks: "great, thank you so much". Anything else in the sentence may be a new problem. */
const THANKS =
  /^((ok|okay|great|perfect|awesome|no|yes|all good|all set|that s all|that is all) )*(many )?(thanks|thank you)( (so much|very much|a lot|again|for (the|your) help|bye))*$/;
const SOLVED =
  /\b(solved it|fixed it|it (worked|works)|working (now|again)|(it|everything) (is|s) working|(is|are|was|were|s|got|been|now|already|all) (solved|fixed|resolved)|^(solved|fixed|resolved))\b/;
/** "It is still not fixed", "it worked yesterday but…", "can you get it fixed?" */
const NOT_SOLVED =
  /\b(not|never|no longer|still|until|unless|before|yesterday|but|however|except|stopped|(?<!working )again|(can|won|isn|wasn|aren|weren|hasn|haven|didn|doesn|don|couldn|wouldn) t|cannot|when|if|need|needs|want|can you|could you|how|hardly|nothing|none|nobody)\b/;
const wrapsUp = (text: string, normalized: string): boolean =>
  DECLINE.test(normalized) ||
  THANKS.test(normalized) ||
  (SOLVED.test(normalized) && !NOT_SOLVED.test(normalized) && !text.includes('?'));
const DECLINE = /^(no|no thanks|no thank you|all good|all set)$/;
const OUT_OF_SCOPE =
  /\b(vacation|salary|payslip|paycheck|meal vouchers?|reimbursement|benefits?|health insurance|payroll|time clock|cleaning|air conditioning|parking)\b/;

const ANALYST_OPTIONS: QuickReply[] = [{ label: 'Talk to an analyst' }];

/**
 * Basic mode: replies by rules, with no LLM. It is plan C when no AI provider is
 * configured or available. It checks tickets, shows deadlines, searches the help center
 * and hands off to an analyst; it does not open tickets through conversation.
 */
export class BasicResponder implements AgentResponder {
  readonly name = BASIC_ENGINE;

  constructor(private readonly serviceDesk: ServiceDeskAccess) {}

  async respond(ctx: AgentContext): Promise<AgentReply> {
    const started = Date.now();
    const steps: AgentStep[] = [];
    const onRetry = (info: RetryInfo) =>
      steps.push({
        label: 'ticket system unstable, tried again',
        detail: `${info.reason} on ${info.method} ${info.path}`,
        status: 'error',
      });
    const { numbers } = this.serviceDesk;
    const sd = this.serviceDesk.forActor(ctx.user.employeeId, { onRetry });
    const t = normalizeText(ctx.text);

    const trace = (fields: Omit<AgentTrace, 'engine' | 'steps' | 'durationMs'>): AgentTrace => ({
      engine: BASIC_ENGINE,
      steps,
      durationMs: Date.now() - started,
      ...fields,
    });

    try {
      // 1) Add information to a ticket: "INC-20311: now Excel freezes too"
      const comment = numbers.readComment(ctx.text);
      if (comment) {
        const { id, body: info } = comment;
        const ticket = await sd.addComment(id, { body: info }, `msg-${ctx.messageId}`);
        steps.push({ label: `updated ${id}`, detail: `Information added: "${info}"` });
        return {
          messages: [
            {
              text: `Done, I added the information to ${id}. The analyst will see it in the ticket history.`,
              blocks: [{ type: 'ticket_card', ticket: toTicketSummary(ticket) }],
              trace: trace({
                intent: 'add_ticket_info',
                understood: `Wants to add information to ${id}.`,
                confidence: 0.95,
                reasoning: 'The message follows the format "ticket number: information".',
              }),
            },
          ],
        };
      }

      // 2) Asked for an analyst
      if (WANTS_ANALYST.test(t)) {
        const ticket = await this.lastTicketInContext(ctx, sd);
        const group: SupportGroup = ticket?.sla.overdue ? 'N2' : 'N1';
        const handoff: HandoffRequest = {
          reason: ticket?.sla.overdue ? 'overdue' : 'employee_request',
          group,
          summary: this.summarize(ctx, ticket),
          confidence: 0.95,
          ...(ticket ? { ticketId: ticket.id } : {}),
        };
        steps.push({ label: 'prepared the summary for the analyst' });
        return {
          messages: [
            {
              text: `I passed this on to ${group} support. Until an analyst takes over, I stay paused in this conversation.`,
              trace: trace({
                intent: 'talk_to_analyst',
                understood: 'Wants to talk to a person from the service desk.',
                confidence: 0.95,
                reasoning: ticket
                  ? `Explicit request for an analyst. ${ticket.id} ${ticket.sla.overdue ? 'is overdue, so it goes to N2' : 'stays with N1'}.`
                  : 'Explicit request for an analyst (handoff rule).',
              }),
            },
          ],
          handoff,
        };
      }

      // 3) How to add information to a ticket
      if (HOW_TO_COMMENT.test(t)) {
        const id = numbers.find(ctx.text);
        return {
          messages: [
            {
              text: `Write the information starting with the ticket number, for example: "${id ? numbers.written(id) : numbers.example}: the problem now happens in Excel too".`,
              trace: trace({
                intent: 'add_ticket_info',
                understood: 'Wants to know how to add information to a ticket.',
                confidence: 0.85,
              }),
            },
          ],
        };
      }

      // 4) Wants to open a ticket (in basic mode, we do not open one through conversation)
      if (WANTS_NEW_TICKET.test(t)) {
        return {
          messages: [
            {
              text: 'In basic mode (no AI) I do not open tickets through the conversation, because I cannot check all the details reliably. I can call an analyst to register it with you.',
              blocks: [{ type: 'quick_replies', options: ANALYST_OPTIONS }],
              trace: trace({
                intent: 'open_ticket',
                understood: 'Wants to open a ticket.',
                confidence: 0.8,
                reasoning:
                  'Opening one requires classifying type, category and priority; without AI, I prefer to pass it on to an analyst.',
              }),
            },
          ],
        };
      }

      // 5) Mentioned a specific ticket
      const id = numbers.find(ctx.text);
      if (id) {
        try {
          const ticket = await sd.getTicket(id);
          steps.push({ label: `checked ${id}` }, { label: 'calculated the deadline', detail: this.slaDetail(ticket) });
          return { messages: [this.ticketStatusMessage(ticket, trace)] };
        } catch (err) {
          if (err instanceof ServiceDeskError && err.kind === 'not_found') {
            steps.push({
              label: `looked for ${id}`,
              detail: "It is not among this employee's tickets.",
              status: 'error',
            });
            return {
              messages: [
                {
                  text: `I could not find ${id} among your tickets. For privacy, I can only show tickets opened by you.`,
                  trace: trace({
                    intent: 'check_ticket',
                    understood: `Wants to know about ${id}.`,
                    confidence: 0.9,
                    reasoning: 'The service desk answered "not found" for this employee.',
                  }),
                },
              ],
            };
          }
          throw err;
        }
      }

      // 6) Wants to know about their own tickets
      if (ASKS_STATUS.test(t) || /\btickets?\b/.test(t)) {
        const tickets = await sd.listTickets({ status: 'open' });
        steps.push({ label: 'checked your tickets', detail: `${tickets.length} open ticket(s).` });
        const understood = 'Wants to know the status of their own tickets.';
        if (tickets.length === 0) {
          return {
            messages: [
              {
                text: 'You have no open tickets at the moment. Do you want to tell me what is going on?',
                trace: trace({
                  intent: 'check_tickets',
                  understood,
                  confidence: 0.85,
                  reasoning: 'Empty list of open tickets.',
                }),
              },
            ],
          };
        }
        if (tickets.length === 1) {
          steps.push({ label: 'calculated the deadline', detail: this.slaDetail(tickets[0]!) });
          return { messages: [this.ticketStatusMessage(tickets[0]!, trace)] };
        }
        return {
          messages: [
            {
              text: `You have ${tickets.length} open tickets. Which one do you want to know about?`,
              blocks: [{ type: 'ticket_list', tickets: tickets.map(toTicketSummary), selectable: true }],
              trace: trace({
                intent: 'check_tickets',
                understood,
                confidence: 0.85,
                reasoning: 'More than one open ticket: I asked them to choose instead of guessing.',
              }),
            },
          ],
        };
      }

      // 7) Thanks / decline
      if (wrapsUp(ctx.text, t)) {
        if (ctx.pendingDraft) {
          const { id: draftId } = ctx.pendingDraft;
          return {
            messages: [
              {
                text: `Draft ${draftId} is still waiting for you: nothing was sent yet. Press Confirm on the card to send it, or Cancel to discard it.`,
                trace: trace({
                  intent: 'draft_waiting',
                  understood: `Said thanks with draft ${draftId} still pending.`,
                  confidence: 0.8,
                  reasoning: 'Thanks is not a confirmation: only an explicit yes sends a draft.',
                }),
              },
            ],
          };
        }
        return {
          messages: [
            {
              text: 'Great! If you need anything else from IT, just write here.',
              trace: trace({
                intent: 'wrap_up',
                understood: 'The matter is solved or nothing else is needed.',
                confidence: 0.8,
              }),
            },
          ],
        };
      }

      // 8) Outside the IT scope
      if (OUT_OF_SCOPE.test(t)) {
        return {
          messages: [
            {
              text: 'This is not an IT topic, so I cannot help with it here. For HR, finance or facilities, please contact that team directly.',
              trace: trace({
                intent: 'out_of_scope',
                understood: 'HR, finance or facilities topic.',
                confidence: 0.75,
                reasoning: 'Scope rule: IT topics only.',
              }),
            },
          ],
        };
      }

      // 9) Help center
      const hits = await this.serviceDesk.searchArticles(ctx.text, 1);
      steps.push({
        label: 'searched the help center',
        detail: hits[0] ? `Best result: "${hits[0].title}" (relevance ${hits[0].score})` : 'No relevant article.',
      });
      const best = hits[0];
      if (best) {
        return {
          messages: [
            {
              text: 'I found this in the help center. See if it helps:',
              blocks: [
                { type: 'article', id: best.id, title: best.title, body: best.body },
                { type: 'quick_replies', options: [{ label: 'That solved it, thanks' }, ...ANALYST_OPTIONS] },
              ],
              trace: trace({
                intent: 'question',
                understood: 'Question or problem that may be answered in the help center.',
                confidence: best.score,
                reasoning: 'Without AI, I use term search; relevance is the term overlap.',
              }),
            },
          ],
        };
      }
      return {
        messages: [
          {
            text: 'I cannot understand this request in basic mode (no AI). I can show your tickets or call an analyst.',
            blocks: [
              {
                type: 'quick_replies',
                options: [{ label: 'See my tickets', value: 'What is the status of my tickets?' }, ...ANALYST_OPTIONS],
              },
            ],
            trace: trace({
              intent: 'unknown',
              confidence: 0.2,
              reasoning: 'No rule and no article matched the message.',
            }),
          },
        ],
      };
    } catch (err) {
      const unavailable = err instanceof ServiceDeskError && err.kind === 'unavailable';
      steps.push({
        label: unavailable ? 'ticket system down' : 'error querying the service desk',
        detail: err instanceof Error ? err.message : String(err),
        status: 'error',
      });
      return {
        messages: [
          {
            text: unavailable
              ? 'The ticket system is down right now (I already tried a few times). Try again shortly or, if it is urgent, talk to an analyst.'
              : 'I could not finish this right now. Can you try again? If you prefer, I can call an analyst.',
            blocks: [{ type: 'quick_replies', options: ANALYST_OPTIONS }],
            trace: trace({
              intent: 'error',
              confidence: 0,
              reasoning: 'Failed to reach the service desk; nothing was changed.',
            }),
          },
        ],
      };
    }
  }

  private slaDetail(t: TicketView): string {
    if (t.sla.paused) return `Clock paused (${TICKET_STATUS_LABELS[t.status].toLowerCase()}).`;
    return `${PRIORITY_LABELS[t.priority]}: ${t.sla.target}. ${t.sla.overdue ? 'Overdue.' : 'On time.'}`;
  }

  private ticketStatusMessage(
    ticket: TicketView,
    trace: (f: Omit<AgentTrace, 'engine' | 'steps' | 'durationMs'>) => AgentTrace,
  ) {
    const blocks: MessageBlock[] = [{ type: 'ticket_card', ticket: toTicketSummary(ticket) }];
    let text: string;
    if (ticket.sla.overdue) {
      text = `Support has not replied within the ${ticket.sla.target} set for ${PRIORITY_LABELS[ticket.priority].toLowerCase()} priority. Do you want me to call an analyst?`;
      blocks.push({
        type: 'quick_replies',
        options: [
          { label: 'Talk to an analyst' },
          {
            label: 'Add information',
            value: `How do I add information to ${this.serviceDesk.numbers.written(ticket.id)}?`,
          },
          { label: 'No, thanks' },
        ],
      });
    } else if (ticket.canReopen) {
      text = 'This ticket was resolved less than 7 days ago. If the problem came back, an analyst can reopen it.';
    } else {
      text = `Status: ${TICKET_STATUS_LABELS[ticket.status].toLowerCase()}. It is on time.`;
    }
    return {
      text,
      blocks,
      trace: trace({
        intent: 'check_ticket',
        understood: `Wants to know about ${ticket.id}.`,
        confidence: 0.9,
        reasoning: ticket.sla.overdue ? 'Overdue ticket: the rule is to offer a handoff.' : 'Ticket on time.',
      }),
    };
  }

  /** Last ticket shown or mentioned in the conversation, to give the handoff some context. */
  private async lastTicketInContext(
    ctx: AgentContext,
    sd: ReturnType<ServiceDeskAccess['forActor']>,
  ): Promise<TicketView | null> {
    for (let i = ctx.history.length - 1; i >= 0; i--) {
      const m = ctx.history[i]!;
      const card = m.blocks.find((b) => b.type === 'ticket_card');
      const id = card?.type === 'ticket_card' ? card.ticket.id : this.serviceDesk.numbers.find(m.text);
      if (id) {
        try {
          return await sd.getTicket(id);
        } catch {
          return null;
        }
      }
    }
    return null;
  }

  private summarize(ctx: AgentContext, ticket: TicketView | null): string {
    const recent = ctx.history
      .filter((m) => m.role === 'employee')
      .slice(-3)
      .map((m) => `"${m.text}"`)
      .join(' · ');
    const about = ticket
      ? `${ticket.id} (${ticket.title}), ${TICKET_STATUS_LABELS[ticket.status].toLowerCase()}, ${PRIORITY_LABELS[ticket.priority].toLowerCase()} priority${ticket.sla.overdue ? ', overdue' : ''}. `
      : '';
    return `${ctx.user.name} asked to talk to an analyst. ${about}Last messages: ${recent}`;
  }
}
