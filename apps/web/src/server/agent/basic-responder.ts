import {
  isOpenStatus,
  normalizeText,
  PRIORITY_LABELS,
  TICKET_STATUS_LABELS,
  ticketNumber,
  type SupportGroup,
  type TicketView,
} from '@sda/domain';
import { ServiceDeskError, type ActorTicketDesk, type RetryInfo } from '@sda/ticket-desk';
import type { DraftService } from '../drafts/service';
import { isApproval } from '../drafts/text-replies';
import type { AgentStep, AgentTrace, MessageBlock, QuickReply } from '../../lib/chat';
import { wantsAnalyst } from './analyst-request';
import { englishTerms } from './search-terms';
import { asksAboutIncident, isSecurityIncident, securityAdvice } from './security-incident';
import { toTicketSummary } from './ticket-summary';
import type { AgentContext, AgentReply, AgentResponder, HandoffRequest, ServiceDeskAccess } from './types';

export const BASIC_ENGINE = 'service desk rules (no AI)';

const ASKS_STATUS =
  /\b(status|my tickets?|open tickets?|progress|any update|meus? chamados?|chamados? abertos?|andamento|alguma novidade)\b/;
const HOW_TO_COMMENT =
  /\b(how (do|can) i add|add (some |more )?info(rmation)?|como (eu )?(adiciono|acrescento|incluo|coloco)( mais)?( uma)? informac(ao|oes)|(adicionar|acrescentar|incluir)( mais)?( uma)? informac(ao|oes))\b/;
const WANTS_NEW_TICKET =
  /\b(open|create|register|log|submit|new)\b.{0,12}\bticket\b|\b(abrir|abre|abra|criar|cria|crie|registrar|registra|registre|novo)\b.{0,12}\bchamado\b/;
/** Only thanks: "great, thank you so much". Anything else in the sentence may be a new problem. */
const THANKS =
  /^((ok|okay|great|perfect|awesome|no|yes|all good|all set|that s all|that is all) )*(many )?(thanks|thank you)( (so much|very much|a lot|again|for (the|your) help|bye))*$/;
/** The whole message says that it is solved: "that solved it, thanks", "it works now". */
const SOLVED =
  /^((ok|okay|great|perfect|yes|thanks|thank you) )*((that|it|this) (solved|fixed) it|it (worked|works|is working|s working)( now| again)?|((it|that|this|everything|the problem|the issue)( is| s| has been)? )?(now |already )?(solved|fixed|resolved)( now)?)( (thanks|thank you)( (so much|very much|a lot))?)*$/;
// The same in Portuguese, without accents: normalizing removes them.
const THANKS_PT =
  /^((ok|okay|certo|otimo|perfeito|beleza|nao|sim|tudo certo|era so isso|e so isso|so isso) )*(muito )?(obrigad[oa]|brigad[oa]|valeu)( (mesmo|demais|pela ajuda|de novo|tchau))*$/;
const SOLVED_PT =
  /^((ok|okay|certo|otimo|perfeito|beleza|sim|obrigad[oa]|valeu) )*((isso|agora|ja|tudo|(o )?problema) )*(resolveu|resolvido|(foi|esta) resolvido|funcionou|funciona|deu certo|(esta|voltou a) (funcionando|funcionar))( (agora|aqui|o problema|tudo))*( (muito )?(obrigad[oa]|valeu))*$/;
/** Something was solved, but maybe not this problem ("the printer I got fixed last week…"): worth asking. */
const MENTIONS_SOLVED =
  /\b(solved|fixed|resolved|it (worked|works)|working (now|again)|resolveu|resolvid[oa]|resolvi|funcionou|deu certo|voltou a funcionar|consertad[oa])\b/;
const NOT_SOLVED =
  /\b(not|never|no longer|still|cannot|(can|won|isn|wasn|aren|hasn|haven|didn|doesn|don) t|nao|nunca|ainda|nem|parou)\b/;
const DECLINE =
  /^(no|no thanks|no thank you|all good|all set|nao|nao (precisa|quero|valeu|obrigad[oa])|tudo (certo|bem))$/;
const NOT_IT =
  'vacation|salary|payslip|paycheck|meal vouchers?|reimbursement|benefits?|health insurance|payroll|time clock|cleaning|air conditioning|parking|ferias|salario|holerite|contracheque|vale (refeicao|alimentacao|transporte)|reembolso|beneficios?|plano de saude|folha de pagamento|ponto eletronico|limpeza (da|do) (sala|andar|banheiro|escritorio)|ar condicionado|estacionamento';
const OUT_OF_SCOPE = new RegExp(`\\b(?:${NOT_IT})\\b`);
/** "I want to talk to someone about my vacation". "…about the vacation system" is IT, and so is anything longer. */
const PERSON_FOR_ANOTHER_TEAM = new RegExp(
  `\\b(?:about|regarding|sobre) (?:(?:my|the|a|o|as|os|minha|minhas|meu|meus) )?(?:${NOT_IT})(?: (?:please|por favor))?$`,
);
/** "My printer won't print", "o Teams travou": a problem, even if no article is about it. */
const REPORTS_PROBLEM =
  /\b(nao (esta |consigo |quer |da para )?(imprim|funcion|abr|lig|conect|carreg|respond|entr|acess|inici|sincroniz|envi|receb|instal|salv|aparec)\w*|parou de|travou|travando|trava|deu erro|da erro|com erro|com defeito|quebrou|quebrad[oa]|(won|doesn|isn|can|didn|don) t (\w+ )?(print|work|open|start|connect|load|respond|turn|sync|send|receive|install|save|show|log|access)\w*|not (working|printing|opening|loading|responding|connecting)|stopped working|(keeps )?(freezing|crashing)|freezes|froze|crashe[sd]|broken|(an|this|the) error)\b/;

/** Fills in what every decision record has in common. */
type MakeTrace = (fields: Omit<AgentTrace, 'engine' | 'steps' | 'durationMs'>) => AgentTrace;

const ANALYST_OPTIONS: QuickReply[] = [{ label: 'Talk to an analyst' }];
const IF_IT_HAPPENED = 'If you think this happened to you, do not wait: talk to an analyst.';

/**
 * Basic mode: replies by rules, with no LLM. It is plan C when no AI provider is
 * configured or available. It checks tickets, shows deadlines, searches the help center
 * and hands off to an analyst; it does not open tickets through conversation.
 */
export class BasicResponder implements AgentResponder {
  readonly name = BASIC_ENGINE;

  constructor(
    private readonly serviceDesk: ServiceDeskAccess,
    private readonly drafts: DraftService,
  ) {}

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

    const trace: MakeTrace = (fields) => ({
      engine: BASIC_ENGINE,
      steps,
      durationMs: Date.now() - started,
      ...fields,
    });

    try {
      // 1) Add information to a ticket: "INC-20311: now Excel freezes too"
      const comment = numbers.readComment(ctx.text);
      if (comment) {
        const ticket = await this.findTicket(sd, comment.id);
        if (!ticket) return { messages: [this.ticketNotFound(comment.id, steps, trace)] };
        if (!isOpenStatus(ticket.status)) {
          return {
            messages: [
              {
                text: `${ticketNumber(ticket.id)} is ${TICKET_STATUS_LABELS[ticket.status].toLowerCase()}, so I cannot add information to it. An analyst can help you from here.`,
                blocks: [
                  { type: 'ticket_card', ticket: toTicketSummary(ticket) },
                  { type: 'quick_replies', options: ANALYST_OPTIONS },
                ],
                trace: trace({
                  intent: 'add_ticket_info',
                  understood: `Wants to add information to ${ticketNumber(ticket.id)}.`,
                  confidence: 0.95,
                  reasoning: 'Information can only be added to an open ticket.',
                }),
              },
            ],
          };
        }
        const draft = await this.drafts.create(
          ctx.conversation.id,
          ctx.user.employeeId,
          { kind: 'comment', data: { ticketId: ticket.id, ticketTitle: ticket.title, text: comment.body } },
          ctx.now,
        );
        steps.push({ label: 'prepared the update', detail: `${draft.view.id} → ${ticketNumber(ticket.id)}` });
        return {
          messages: [
            {
              text: `I will add this to ${ticketNumber(ticket.id)} as soon as you confirm.`,
              blocks: [{ type: 'ticket_draft', draft: draft.view }],
              trace: trace({
                intent: 'add_ticket_info',
                understood: `Wants to add information to ${ticketNumber(ticket.id)}.`,
                confidence: 0.95,
                reasoning:
                  'The message follows the format "ticket number: information". Nothing is saved before Confirm.',
              }),
            },
          ],
        };
      }

      // 2) Possible security incident: does not wait for a question or a button
      if (isSecurityIncident(ctx.text)) {
        steps.push({ label: 'prepared the summary for the analyst' });
        return {
          messages: [
            {
              text: securityAdvice(ctx.text),
              trace: trace({
                intent: 'security_incident',
                understood: 'Reports something that may be a security incident.',
                confidence: 0.8,
                reasoning: 'Rule: a possible security incident goes straight to N2.',
              }),
            },
          ],
          handoff: {
            reason: 'security',
            group: 'N2',
            summary: `Possible security incident reported by ${ctx.user.name}: "${ctx.text}"`,
          },
        };
      }

      // 3) Asked for an analyst
      const anotherTeam = PERSON_FOR_ANOTHER_TEAM.test(t);
      if (wantsAnalyst(ctx.text) && !anotherTeam) {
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
                  ? `Explicit request for an analyst. ${ticketNumber(ticket.id)} ${ticket.sla.overdue ? 'is overdue, so it goes to N2' : 'stays with N1'}.`
                  : 'Explicit request for an analyst (handoff rule).',
              }),
            },
          ],
          handoff,
        };
      }

      // 4) How to add information to a ticket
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

      // 5) Wants to open a ticket (in basic mode, we do not open one through conversation)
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

      // 6) Mentioned a specific ticket
      const id = numbers.find(ctx.text);
      if (id) {
        const ticket = await this.findTicket(sd, id);
        if (!ticket) return { messages: [this.ticketNotFound(id, steps, trace)] };
        steps.push({ label: `checked ${id}` }, { label: 'calculated the deadline', detail: this.slaDetail(ticket) });
        return { messages: [this.ticketStatusMessage(ticket, trace)] };
      }

      // 7) Wants to know about their own tickets
      if (ASKS_STATUS.test(t) || /\b(tickets?|chamados?)\b/.test(t)) {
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

      // 8) Thanks / decline
      const asks = ctx.text.includes('?');
      const wrapsUp =
        DECLINE.test(t) || THANKS.test(t) || THANKS_PT.test(t) || ((SOLVED.test(t) || SOLVED_PT.test(t)) && !asks);
      if (ctx.pendingDraft && (wrapsUp || isApproval(ctx.text))) {
        const { id: draftId } = ctx.pendingDraft;
        return {
          messages: [
            {
              text: `Draft ${draftId} is still waiting for you: nothing was sent yet. Press Confirm on the card to send it, or Cancel to discard it.`,
              trace: trace({
                intent: 'draft_waiting',
                understood: `Answered something else with draft ${draftId} still pending.`,
                confidence: 0.8,
                reasoning: 'Only an explicit yes right after the draft, or the Confirm button, sends it.',
              }),
            },
          ],
        };
      }
      if (wrapsUp) {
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

      if (MENTIONS_SOLVED.test(t) && !NOT_SOLVED.test(t) && !asks) {
        return {
          messages: [
            {
              text: 'Is the problem solved?',
              blocks: [
                {
                  type: 'quick_replies',
                  options: [{ label: 'Yes, it is solved', value: 'That solved it, thanks' }, ...ANALYST_OPTIONS],
                },
              ],
              trace: trace({
                intent: 'confirm_solved',
                understood: 'Mentions something that was solved, maybe not this problem.',
                confidence: 0.4,
                reasoning: 'Without AI, I ask instead of guessing.',
              }),
            },
          ],
        };
      }

      // 9) Outside the IT scope
      if (OUT_OF_SCOPE.test(t)) {
        return {
          messages: [
            {
              text: 'This is not an IT topic, so I cannot help with it here. For HR, finance or facilities, please contact that team directly.',
              ...(anotherTeam ? { blocks: [{ type: 'quick_replies' as const, options: ANALYST_OPTIONS }] } : {}),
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

      // 10) Help center
      const hits = await this.searchArticles(ctx.text);
      steps.push({
        label: 'searched the help center',
        detail: hits[0] ? `Best result: "${hits[0].title}" (relevance ${hits[0].score})` : 'No relevant article.',
      });
      const best = hits[0];
      const asksIncident = asksAboutIncident(ctx.text);
      if (best) {
        return {
          messages: [
            {
              text: `I found this in the help center. See if it helps:${asksIncident ? `\n\n${IF_IT_HAPPENED}` : ''}`,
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
      if (asksIncident) {
        return {
          messages: [
            {
              text: `I cannot answer this in basic mode (no AI). ${IF_IT_HAPPENED}`,
              blocks: [{ type: 'quick_replies', options: ANALYST_OPTIONS }],
              trace: trace({
                intent: 'security_question',
                understood: 'Asks about a security incident, without saying that it happened.',
                confidence: 0.6,
                reasoning: 'A question is not an incident: I offer an analyst instead of calling one.',
              }),
            },
          ],
        };
      }
      if (REPORTS_PROBLEM.test(t)) {
        return {
          messages: [
            {
              text: 'I found nothing about this problem in the help center, and in basic mode (no AI) I do not open tickets through the conversation. I can call an analyst to look at it with you.',
              blocks: [{ type: 'quick_replies', options: ANALYST_OPTIONS }],
              trace: trace({
                intent: 'report_problem',
                understood: 'Reports a problem that no article is about.',
                confidence: 0.6,
                reasoning: 'Without AI, I cannot classify a new ticket: I offer an analyst.',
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

  /** The articles may be in English or in Portuguese, whatever the employee writes in. */
  private async searchArticles(text: string) {
    const inEnglish = englishTerms(text);
    const found = await Promise.all(
      [text, ...(inEnglish ? [inEnglish] : [])].map((query) => this.serviceDesk.searchArticles(query, 1)),
    );
    return found.flat().sort((a, b) => b.score - a.score);
  }

  /** The ticket, or null if it is not among this employee's. */
  private async findTicket(sd: ActorTicketDesk, id: string): Promise<TicketView | null> {
    try {
      return await sd.getTicket(id);
    } catch (err) {
      if (err instanceof ServiceDeskError && err.kind === 'not_found') return null;
      throw err;
    }
  }

  private ticketNotFound(id: string, steps: AgentStep[], trace: MakeTrace) {
    steps.push({
      label: `looked for ${ticketNumber(id)}`,
      detail: "It is not among this employee's tickets.",
      status: 'error',
    });
    return {
      text: `I could not find ${ticketNumber(id)} among your tickets. For privacy, I can only show tickets opened by you.`,
      trace: trace({
        intent: 'check_ticket',
        understood: `Wants to know about ${ticketNumber(id)}.`,
        confidence: 0.9,
        reasoning: 'The service desk answered "not found" for this employee.',
      }),
    };
  }

  private slaDetail(t: TicketView): string {
    if (t.sla.paused) return `Clock paused (${TICKET_STATUS_LABELS[t.status].toLowerCase()}).`;
    return `${PRIORITY_LABELS[t.priority]}: ${t.sla.target}. ${t.sla.overdue ? 'Overdue.' : 'On time.'}`;
  }

  private ticketStatusMessage(ticket: TicketView, trace: MakeTrace) {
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
            value: `How do I add information to ${ticketNumber(ticket.id)}?`,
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
        understood: `Wants to know about ${ticketNumber(ticket.id)}.`,
        confidence: 0.9,
        reasoning: ticket.sla.overdue ? 'Overdue ticket: the rule is to offer a handoff.' : 'Ticket on time.',
      }),
    };
  }

  /** Last ticket shown or mentioned in the conversation, to give the handoff some context. */
  private async lastTicketInContext(ctx: AgentContext, sd: ActorTicketDesk): Promise<TicketView | null> {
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
      ? `${ticketNumber(ticket.id)} (${ticket.title}), ${TICKET_STATUS_LABELS[ticket.status].toLowerCase()}, ${PRIORITY_LABELS[ticket.priority].toLowerCase()} priority${ticket.sla.overdue ? ', overdue' : ''}. `
      : '';
    return `${ctx.user.name} asked to talk to an analyst. ${about}Last messages: ${recent}`;
  }
}
