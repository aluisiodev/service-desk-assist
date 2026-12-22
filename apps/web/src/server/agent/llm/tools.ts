import { createTool } from '@mastra/core/tools';
import {
  CATEGORIES,
  CATEGORY_LABELS,
  classifyPriority,
  computeDueAt,
  IMPACT_LABELS,
  IMPACTS,
  isOpenStatus,
  PRIORITY_LABELS,
  SLA_POLICY,
  TICKET_STATUS_LABELS,
  type HandoffReason,
  type SupportGroup,
  type TicketView,
} from '@sda/domain';
import { ServiceDeskError } from '@sda/service-desk-client';
import { z } from 'zod';
import { formatDateTime, formatRelative } from '../../../lib/format';
import type { FinalAnswer, TurnState } from './turn';

/**
 * Service-desk assist tools. Each one reads the current turn from the RequestContext: the
 * employee id comes from the session (never from the model), and the Appendix A rules
 * (priority, deadline, duplicates, confirmation) are applied here, in code.
 */

export const TURN_KEY = 'turn';

function turnOf(context: { requestContext?: { get: (key: never) => unknown } | undefined }): TurnState {
  const turn = context.requestContext?.get(TURN_KEY as never) as TurnState | undefined;
  if (!turn) throw new Error('Agent turn missing from the RequestContext');
  return turn;
}

const DUPLICATE_SCORE = 0.6;
const tz = 'America/Sao_Paulo';
const hhmm = (d: Date) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(d);
const day = (d: Date) => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: tz }).format(d);
const dueText = (due: Date, now: Date) =>
  day(due) === day(now) ? `by ${hhmm(due)}` : `by ${day(due)} at ${hhmm(due)}`;

/** Compact summary (fewer tokens) of a ticket for the model. */
function summary(t: TicketView) {
  return {
    id: t.id,
    type: t.type,
    title: t.title,
    category: CATEGORY_LABELS[t.category],
    status: TICKET_STATUS_LABELS[t.status],
    priority: PRIORITY_LABELS[t.priority],
    opened_at: formatDateTime(t.createdAt),
    last_update: formatRelative(t.updatedAt),
    deadline: t.sla.paused ? 'paused' : t.sla.target,
    overdue: t.sla.overdue,
    can_reopen: t.canReopen,
  };
}

/** Service desk failures become a tool result (the model explains them to the employee). */
function failure(turn: TurnState, label: string, err: unknown) {
  const unavailable = err instanceof ServiceDeskError && err.kind === 'unavailable';
  turn.step({ label, detail: err instanceof Error ? err.message : String(err), status: 'error' });
  return {
    error: unavailable
      ? 'The ticket system is down right now. Tell the employee and suggest trying again shortly or talking to an analyst.'
      : err instanceof Error
        ? err.message
        : 'Failed to query the service desk.',
  };
}

export const listTickets = createTool({
  id: 'list_tickets',
  description:
    "Lists the employee's tickets (open ones only, by default), with status, priority and whether they are overdue. Use it before opening a ticket and when they ask about tickets without giving a number.",
  inputSchema: z.object({
    include_closed: z.boolean().default(false).describe('true to include resolved and closed tickets'),
  }),
  execute: async ({ include_closed }, context) => {
    const turn = turnOf(context);
    try {
      const tickets = await turn.sd.listTickets({ status: include_closed ? 'all' : 'open' });
      turn.remember(tickets);
      turn.step({ label: 'checked your tickets', detail: `${tickets.length} ticket(s) found.` });
      return { tickets: tickets.map(summary) };
    } catch (err) {
      return failure(turn, 'could not check the tickets', err);
    }
  },
});

export const getTicket = createTool({
  id: 'get_ticket',
  description:
    "Details of one of the employee's tickets by number (e.g. INC-20311), with its deadline and recent history.",
  inputSchema: z.object({ id: z.string().describe('Ticket number, e.g. INC-20311 or REQ-10442') }),
  execute: async ({ id }, context) => {
    const turn = turnOf(context);
    try {
      const ticket = await turn.sd.getTicket(id);
      turn.remember([ticket]);
      const events = await turn.sd.getTicketEvents(ticket.id).catch(() => []);
      turn.step({ label: `checked ${ticket.id}` });
      turn.step({
        label: 'calculated the deadline',
        detail: ticket.sla.paused
          ? 'Clock paused.'
          : `${PRIORITY_LABELS[ticket.priority]}: ${ticket.sla.target}. ${ticket.sla.overdue ? 'Overdue.' : 'On time.'}`,
      });
      return {
        ticket: {
          ...summary(ticket),
          description: ticket.description,
          group: ticket.assignedGroup,
          history: events.slice(-3).map((e) => ({ when: formatRelative(e.at), kind: e.kind, text: e.body })),
        },
      };
    } catch (err) {
      if (err instanceof ServiceDeskError && err.kind === 'not_found') {
        turn.step({
          label: `looked for ${id}`,
          detail: "It is not among this employee's tickets.",
          status: 'error',
        });
        return {
          error: `${id} is not among this employee's tickets. For privacy, do not say whether it exists.`,
        };
      }
      return failure(turn, `could not check ${id}`, err);
    }
  },
});

export const searchHelpCenter = createTool({
  id: 'search_help_center',
  description:
    'Searches articles in the IT help center. Use it for questions and before opening a ticket: if an article solves it, do not open a ticket. Mind the conditions in the article (e.g. applies to Windows 10 only).',
  inputSchema: z.object({ query: z.string().min(2).describe('Keywords of the problem, e.g. "vpn error 809"') }),
  execute: async ({ query }, context) => {
    const turn = turnOf(context);
    try {
      const hits = await turn.deps.serviceDesk.searchArticles(query, 3);
      for (const h of hits) turn.articles.set(h.id, h);
      turn.step({
        label: 'searched the help center',
        detail: hits[0] ? `Best result: "${hits[0].title}" (relevance ${hits[0].score}).` : 'No relevant article.',
      });
      return { articles: hits.map((h) => ({ id: h.id, title: h.title, text: h.body, relevance: h.score })) };
    } catch (err) {
      return failure(turn, 'could not search the help center', err);
    }
  },
});

export const draftTicket = createTool({
  id: 'draft_ticket',
  description:
    'Prepares the DRAFT of a new ticket for the employee to review. It does not create the ticket: that only happens when they confirm. The system calculates the priority and the deadline from the facts you give. Only call it once you know who is affected.',
  inputSchema: z.object({
    type: z
      .enum(['INC', 'REQ'])
      .describe('INC: something stopped or does not work. REQ: request for access, equipment or software.'),
    category: z
      .enum(CATEGORIES)
      .describe(`One of: ${CATEGORIES.map((c) => `${c} (${CATEGORY_LABELS[c]})`).join(', ')}`),
    title: z.string().min(5).max(120).describe('Short, specific title'),
    description: z
      .string()
      .min(10)
      .max(1500)
      .describe(
        'Full description so the analyst does not have to ask again: what happens, since when, what was already tried, environment.',
      ),
    impact: z.enum(IMPACTS).describe('Who is affected'),
    blocks_work: z.boolean().describe('Prevents work (true) or only gets in the way (false)'),
    has_workaround: z.boolean().describe('There is a way around it'),
    same_day_commitment: z.boolean().describe('There is a commitment today that depends on the fix'),
    is_different_problem: z
      .boolean()
      .default(false)
      .describe('true only if the employee confirmed it is NOT the same problem as a similar open ticket'),
  }),
  execute: async (input, context) => {
    const turn = turnOf(context);
    const now = turn.ctx.now;

    // "No duplicates" rule (Appendix A), enforced by the code.
    if (!input.is_different_problem) {
      try {
        const matches = await turn.sd.findSimilar({
          text: `${input.title} ${input.description}`,
          category: input.category,
        });
        const best = matches.find((m) => m.score >= DUPLICATE_SCORE);
        if (best) {
          turn.remember([best.ticket]);
          turn.step({
            label: 'found a similar ticket',
            detail: `${best.ticket.id} (similarity ${best.score}).`,
          });
          return best.reason === 'open_duplicate'
            ? {
                ok: false,
                reason: 'open_ticket_exists',
                ticket: summary(best.ticket),
                guidance:
                  'Do not open another one. Show the existing ticket and offer to add information to it (draft_ticket_update). Only open a new one if the employee says it is a different problem.',
              }
            : {
                ok: false,
                reason: 'recently_resolved',
                ticket: summary(best.ticket),
                guidance:
                  'It was resolved up to 7 days ago: offer to reopen it (draft_ticket_update with action "reopen").',
              };
        }
      } catch (err) {
        return failure(turn, 'could not check for duplicates', err);
      }
    }

    const decision = classifyPriority({
      type: input.type,
      impact: input.impact,
      blocksWork: input.blocks_work,
      hasWorkaround: input.has_workaround,
      sameDayCommitment: input.same_day_commitment,
    });
    turn.step({
      label: 'classified the priority',
      detail: `${PRIORITY_LABELS[decision.priority]}: ${decision.reason}`,
    });
    const due = computeDueAt(decision.priority, now);
    const target = SLA_POLICY[decision.priority].label;
    turn.step({ label: 'checked the SLA', detail: `${target}: reply ${dueText(due, now)}.` });

    const draft = await turn.deps.drafts.create(
      turn.ctx.conversation.id,
      turn.ctx.user.employeeId,
      {
        kind: 'create',
        data: {
          type: input.type,
          category: input.category,
          title: input.title,
          description: input.description,
          priority: decision.priority,
          priorityReason: decision.reason,
          impact: input.impact,
          dueAt: due.toISOString(),
          slaTarget: target,
        },
      },
      now,
    );
    turn.draft = draft.view;
    turn.step({ label: 'prepared the draft', detail: draft.view.id });
    return {
      ok: true,
      draft: draft.view.id,
      priority: PRIORITY_LABELS[decision.priority],
      priority_reason: decision.reason,
      impact: IMPACT_LABELS[input.impact],
      support_reply: `${dueText(due, now)} (${target})`,
      assumptions: decision.assumptions,
      guidance:
        'The employee sees the draft with the Confirm, Edit and Cancel buttons. Explain the priority in one sentence and ask them to review it. Do not say the ticket was created.',
    };
  },
});

export const draftTicketUpdate = createTool({
  id: 'draft_ticket_update',
  description:
    'Prepares the draft of an update to an existing ticket: add new information (open ticket) or reopen it (resolved up to 7 days ago). It is only saved after the employee confirms.',
  inputSchema: z.object({
    id: z.string().describe('Ticket number'),
    action: z.enum(['add_info', 'reopen']),
    text: z.string().min(5).max(1500).describe('New information or reason to reopen, written for the analyst'),
  }),
  execute: async ({ id, action, text }, context) => {
    const turn = turnOf(context);
    let ticket: TicketView;
    try {
      ticket = await turn.sd.getTicket(id);
      turn.remember([ticket]);
    } catch (err) {
      if (err instanceof ServiceDeskError && err.kind === 'not_found') {
        return { ok: false, error: `${id} is not among this employee's tickets.` };
      }
      return failure(turn, `could not check ${id}`, err);
    }
    if (action === 'add_info' && !isOpenStatus(ticket.status)) {
      return {
        ok: false,
        error: ticket.canReopen
          ? 'The ticket is resolved. Offer to reopen it.'
          : 'The ticket was closed more than 7 days ago. Offer to open a new one.',
      };
    }
    if (action === 'reopen' && !ticket.canReopen) {
      return {
        ok: false,
        error: isOpenStatus(ticket.status)
          ? 'The ticket is still open. Offer to add information to it.'
          : 'Resolved more than 7 days ago: it cannot be reopened. Offer to open a new one.',
      };
    }
    const draft = await turn.deps.drafts.create(
      turn.ctx.conversation.id,
      turn.ctx.user.employeeId,
      {
        kind: action === 'add_info' ? 'comment' : 'reopen',
        data: { ticketId: ticket.id, ticketTitle: ticket.title, text },
      },
      turn.ctx.now,
    );
    turn.draft = draft.view;
    turn.step({
      label: action === 'add_info' ? 'prepared the update' : 'prepared the reopening',
      detail: `${draft.view.id} → ${ticket.id}`,
    });
    return {
      ok: true,
      draft: draft.view.id,
      guidance:
        'The draft shows the Confirm and Cancel buttons. Ask the employee to review it. Do not say it is already done.',
    };
  },
});

const HANDOFF_REASONS: Record<string, HandoffReason> = {
  employee_request: 'employee_request',
  critical_case: 'critical',
  overdue_ticket: 'overdue',
  low_confidence: 'low_confidence',
};

export const transferToAnalyst = createTool({
  id: 'transfer_to_analyst',
  description:
    'Transfers the conversation to a human analyst. Use it when: the employee asks; the case is critical (work stopped for a team or the whole company); a ticket is overdue and they want help; or you are not confident about what to do. After that you stay paused.',
  inputSchema: z.object({
    reason: z.enum(['employee_request', 'critical_case', 'overdue_ticket', 'low_confidence']),
    summary: z
      .string()
      .min(20)
      .max(1500)
      .describe(
        'Case summary for the analyst: the problem, what was already done/checked, the related ticket and what the employee needs.',
      ),
    ticket: z.string().optional().describe('Number of the related ticket, if any'),
    confidence: z.number().min(0).max(1).optional(),
  }),
  execute: async ({ reason: requested, summary: caseSummary, ticket, confidence }, context) => {
    const turn = turnOf(context);
    const reason = HANDOFF_REASONS[requested] ?? 'employee_request';
    const group: SupportGroup = reason === 'critical' || reason === 'overdue' ? 'N2' : 'N1';
    let ticketId: string | undefined;
    if (ticket) {
      // Only carry the ticket if it really belongs to this employee.
      ticketId = await turn.sd
        .getTicket(ticket)
        .then((t) => t.id)
        .catch(() => undefined);
    }
    turn.handoff = {
      reason,
      group,
      summary: caseSummary,
      ...(confidence !== undefined ? { confidence } : {}),
      ...(ticketId ? { ticketId } : {}),
    };
    turn.step({ label: 'prepared the summary for the analyst', detail: `${group} support.` });
    return {
      ok: true,
      group: `${group} support`,
      guidance:
        'Say that you passed it on and that you stay paused until the analyst takes over. Do not promise a time: the system shows it.',
    };
  },
});

/** Fields of the final answer (also used to read the answer when the model writes it as text). */
export const ReplyInputSchema = z.object({
  message: z.string().min(1).max(1200).describe('Text for the employee, in English, short and clear, no markdown'),
  intent: z
    .string()
    .describe(
      'Identified intent, in snake_case: e.g. open_ticket, check_ticket, question, add_ticket_info, talk_to_analyst, out_of_scope, greeting',
    ),
  understanding: z.string().describe('In one sentence, what you understood the employee wants'),
  confidence: z.number().min(0).max(1).describe('How confident you are in the decision, from 0 to 1'),
  reason: z.string().describe('Why you chose this action, citing the service desk rule when there is one'),
  show_tickets: z
    .array(z.string())
    .max(5)
    .default([])
    .describe('Numbers of tickets checked in this turn to show as a card (1) or as a list to choose from (several)'),
  show_article: z.string().optional().describe('Id of the help center article to show, if useful'),
  question: z.string().optional().describe('Highlighted question, when you need a piece of information'),
  options: z.array(z.string().max(60)).max(4).default([]).describe('Quick reply options (up to 4)'),
});

export function toFinalAnswer(input: z.output<typeof ReplyInputSchema>): FinalAnswer {
  return {
    message: input.message,
    intent: input.intent,
    understood: input.understanding,
    confidence: input.confidence,
    reasoning: input.reason,
    showTickets: input.show_tickets,
    showArticle: input.show_article,
    question: input.question,
    options: input.options,
  };
}

export const reply = createTool({
  id: 'reply',
  description:
    'Delivers the final answer to the employee. ALWAYS call it once, last, in every turn. The decision fields are visible under "why?".',
  inputSchema: ReplyInputSchema,
  execute: async (input, context) => {
    const turn = turnOf(context);
    turn.final = toFinalAnswer(input);
    return { ok: true };
  },
});

export const AGENT_TOOLS = {
  list_tickets: listTickets,
  get_ticket: getTicket,
  search_help_center: searchHelpCenter,
  draft_ticket: draftTicket,
  draft_ticket_update: draftTicketUpdate,
  transfer_to_analyst: transferToAnalyst,
  reply,
};
