import { createTool } from '@mastra/core/tools';
import {
  CATEGORIES,
  CATEGORY_LABELS,
  classifyPriority,
  computeDueAt,
  DUPLICATE_ASK_THRESHOLD,
  IMPACT_LABELS,
  IMPACTS,
  isOpenStatus,
  isUrgentHandoff,
  PRIORITY_LABELS,
  TICKET_STATUS_LABELS,
  ticketNumber,
  type Category,
  type HandoffReason,
  type SupportGroup,
  type TicketView,
} from '@sda/domain';
import { ServiceDeskError } from '@sda/ticket-desk';
import { z } from 'zod';
import type { MessageBlock } from '../../../lib/chat';
import { formatDateTime, formatDue, formatRelative } from '../../../lib/format';
import { company } from '../../company';
import { falseClaims, type ClaimKind, type FalseClaim } from './claims';
import { factsOf } from './facts';
import type { FinalAnswer, TurnState } from './turn';

/**
 * Service-desk assist tools. Each one reads the current turn from the RequestContext: the
 * employee id comes from the session (never from the model), and the service desk rules
 * (priority, deadline, duplicates, confirmation) are applied here, in code.
 */

export const TURN_KEY = 'turn';

function turnOf(context: { requestContext?: { get: (key: never) => unknown } | undefined }): TurnState {
  const turn = context.requestContext?.get(TURN_KEY as never) as TurnState | undefined;
  if (!turn) throw new Error('Agent turn missing from the RequestContext');
  return turn;
}

/** Did the employee see (or write) this ticket number before the current message was answered? */
const wasMentioned = (turn: TurnState, id: string): boolean =>
  turn.ctx.history.some(
    (m) =>
      turn.deps.serviceDesk.numbers.findAll(m.text).includes(id) || m.blocks.some((b) => ticketIdsIn(b).includes(id)),
  );

function ticketIdsIn(b: MessageBlock): readonly (string | null)[] {
  if (b.type === 'ticket_card') return [b.ticket.id];
  if (b.type === 'ticket_list') return b.tickets.map((t) => t.id);
  if (b.type === 'ticket_draft') return [b.draft.ticketId, b.draft.kind === 'create' ? null : b.draft.data.ticketId];
  return [];
}

const dueText = (due: Date, now: Date) => {
  const text = formatDue(due, now);
  return `by ${text.replace(', ', ' at ')}`;
};

/** Compact summary (fewer tokens) of a ticket for the model. */
function summary(t: TicketView, now: Date) {
  return {
    id: ticketNumber(t.id),
    type: t.type,
    title: t.title,
    category: CATEGORY_LABELS[t.category],
    status: TICKET_STATUS_LABELS[t.status],
    priority: PRIORITY_LABELS[t.priority],
    opened_at: formatDateTime(t.createdAt),
    last_update: formatRelative(t.updatedAt, now),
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
      return { tickets: tickets.map((t) => summary(t, turn.ctx.now)) };
    } catch (err) {
      return failure(turn, 'could not check the tickets', err);
    }
  },
});

export const getTicket = createTool({
  id: 'get_ticket',
  description: "Details of one of the employee's tickets by number, with its deadline and recent history.",
  inputSchema: z.object({
    id: z.string().describe('Ticket number, exactly as listed or as the employee wrote it, e.g. INC-20311'),
  }),
  execute: async ({ id }, context) => {
    const turn = turnOf(context);
    try {
      const ticket = await turn.sd.getTicket(id);
      turn.remember([ticket]);
      const events = await turn.sd.getTicketEvents(ticket.id).catch(() => []);
      turn.step({ label: `checked ${ticketNumber(ticket.id)}` });
      turn.step({
        label: 'calculated the deadline',
        detail: ticket.sla.paused
          ? 'Clock paused.'
          : `${PRIORITY_LABELS[ticket.priority]}: ${ticket.sla.target}. ${ticket.sla.overdue ? 'Overdue.' : 'On time.'}`,
      });
      return {
        ticket: {
          ...summary(ticket, turn.ctx.now),
          description: ticket.description,
          group: ticket.assignedGroup,
          history: events
            .slice(-3)
            .map((e) => ({ when: formatRelative(e.at, turn.ctx.now), kind: e.kind, text: e.body })),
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
  inputSchema: z.object({
    query: z
      .string()
      .min(2)
      .describe(
        'Keywords of the problem in English, the language of the articles, even if the employee writes in another one. E.g. "vpn error 809"',
      ),
  }),
  execute: async ({ query }, context) => {
    const turn = turnOf(context);
    try {
      const hits = await turn.deps.serviceDesk.searchArticles(query, 3);
      for (const h of hits) turn.articles.set(h.id, h);
      turn.step({
        label: 'searched the help center',
        detail: hits[0] ? `Best result: "${hits[0].title}" (relevance ${hits[0].score}).` : 'No relevant article.',
      });
      if (hits.length === 0) {
        return {
          articles: [],
          guidance:
            'No article has these words. Search once more with other keywords, in English. If there is still nothing, say that you found no article and offer to open a ticket: do not give steps or name tools from your own knowledge.',
        };
      }
      return { articles: hits.map((h) => ({ id: h.id, title: h.title, text: h.body, relevance: h.score })) };
    } catch (err) {
      return failure(turn, 'could not search the help center', err);
    }
  },
});

/** The labels alone were not enough: a license, for example, was taken for "access". */
const CATEGORY_HINTS: Record<Category, string> = {
  access: 'accounts, passwords, permissions for folders and systems; never a license',
  network_vpn: 'Wi-Fi, network, VPN',
  hardware: 'laptops, monitors, printers, accessories',
  software: 'programs: installing, buying a license, errors',
  email: 'mailbox, calendar, Outlook',
  other: 'none of these',
};

export const draftTicket = createTool({
  id: 'draft_ticket',
  description:
    'Prepares the DRAFT of a new ticket for the employee to review. It does not create the ticket: that only happens when they confirm. The system calculates the priority and the deadline from the facts you give. Only call it once you know who is affected.',
  inputSchema: z.object({
    type: z
      .enum(['INC', 'REQ'])
      .describe(
        'INC: something they already had stopped or does not work, including a locked account or password. REQ: they ask for something new (access, equipment, software).',
      ),
    category: z.enum(CATEGORIES).describe(`One of: ${CATEGORIES.map((c) => `${c} (${CATEGORY_HINTS[c]})`).join('; ')}`),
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
    security_incident: z
      .boolean()
      .default(false)
      .describe('Phishing, malware, a leaked password, or a lost or stolen device'),
    is_different_problem: z
      .boolean()
      .default(false)
      .describe('true only if the employee confirmed it is NOT the same problem as a similar open ticket'),
  }),
  execute: async (input, context) => {
    const turn = turnOf(context);
    const now = turn.ctx.now;

    // "No duplicates" rule, enforced by the code. The employee can only say that it is a different
    // problem after seeing the other ticket, so the model's word is not enough.
    let notDuplicate = false;
    try {
      const matches = await turn.sd.findSimilar({
        text: `${input.title} ${input.description}`,
        category: input.category,
      });
      const best = matches.find((m) => m.score >= DUPLICATE_ASK_THRESHOLD);
      notDuplicate = best !== undefined && input.is_different_problem && wasMentioned(turn, best.ticket.id);
      if (best && !notDuplicate) {
        turn.remember([best.ticket]);
        turn.step({
          label: 'found a similar ticket',
          detail: `${ticketNumber(best.ticket.id)} (similarity ${best.score}).`,
        });
        return best.reason === 'open_duplicate'
          ? {
              ok: false,
              reason: 'open_ticket_exists',
              ticket: summary(best.ticket, now),
              guidance:
                'Do not open another one. Show the existing ticket and offer to add information to it (draft_ticket_update). Only open a new one if the employee says it is a different problem.',
            }
          : {
              ok: false,
              reason: 'recently_resolved',
              ticket: summary(best.ticket, now),
              guidance:
                'It was resolved up to 7 days ago: offer to reopen it (draft_ticket_update with action "reopen").',
            };
      }
    } catch (err) {
      return failure(turn, 'could not check for duplicates', err);
    }

    const decision = classifyPriority({
      type: input.type,
      impact: input.impact,
      blocksWork: input.blocks_work,
      hasWorkaround: input.has_workaround,
      sameDayCommitment: input.same_day_commitment,
      securityIncident: input.security_incident,
    });
    turn.step({
      label: 'classified the priority',
      detail: `${PRIORITY_LABELS[decision.priority]}: ${decision.reason}`,
    });
    const due = computeDueAt(decision.priority, now, company().policy);
    const target = company().policy.sla[decision.priority].label;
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
          ...(notDuplicate ? { notDuplicate } : {}),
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
          : 'The ticket is closed and cannot be reopened. Offer to open a new one.',
      };
    }
    if (action === 'reopen' && !ticket.canReopen) {
      return {
        ok: false,
        error: isOpenStatus(ticket.status)
          ? 'The ticket is still open. Offer to add information to it.'
          : 'This ticket can no longer be reopened. Offer to open a new one.',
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
      detail: `${draft.view.id} → ${ticketNumber(ticket.id)}`,
    });
    return {
      ok: true,
      draft: draft.view.id,
      guidance:
        'The draft shows the Confirm and Cancel buttons. Ask the employee to review it. Do not say it is already done.',
    };
  },
});

const TRANSFER_REASONS = [
  'employee_request',
  'critical_case',
  'security_incident',
  'overdue_ticket',
  'low_confidence',
] as const;
type TransferReason = (typeof TRANSFER_REASONS)[number];

const HANDOFF_REASONS: Record<TransferReason, HandoffReason> = {
  employee_request: 'employee_request',
  critical_case: 'critical',
  security_incident: 'security',
  overdue_ticket: 'overdue',
  low_confidence: 'low_confidence',
};

export const transferToAnalyst = createTool({
  id: 'transfer_to_analyst',
  description:
    'Transfers the conversation to a human analyst. Use it when: the employee asks; the case is critical (work stopped for a team or the whole company, with no workaround); it may be a security incident; a ticket is overdue and they want help; or you are not confident about what to do. After that you stay paused.',
  inputSchema: z.object({
    reason: z.enum(TRANSFER_REASONS),
    impact: z.enum(IMPACTS).optional().describe('Required for critical_case: who is affected'),
    blocks_work: z.boolean().optional().describe('Required for critical_case: work stopped'),
    has_workaround: z.boolean().optional().describe('For critical_case: there is a way around it'),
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
  execute: async (input, context) => {
    const { summary: caseSummary, confidence } = input;
    const turn = turnOf(context);
    const reason = HANDOFF_REASONS[input.reason];
    const group: SupportGroup = isUrgentHandoff(reason) || reason === 'overdue' ? 'N2' : 'N1';
    // Only carry the ticket if it really belongs to this employee.
    let related = input.ticket ? await turn.sd.getTicket(input.ticket).catch(() => undefined) : undefined;

    // N2 and the shortest deadline depend on facts, not on the reason the model chose.
    if (reason === 'critical' && related?.priority !== 'critical') {
      if (input.impact === undefined || input.blocks_work === undefined) {
        return { ok: false, error: 'For critical_case, also give impact and blocks_work.' };
      }
      const { priority } = classifyPriority({
        type: 'INC',
        impact: input.impact,
        blocksWork: input.blocks_work,
        hasWorkaround: input.has_workaround ?? false,
        sameDayCommitment: false,
      });
      if (priority !== 'critical') {
        turn.step({ label: 'checked whether it is critical', detail: 'By the facts of the conversation, it is not.' });
        return {
          ok: false,
          error:
            'By these facts it is not critical: that takes work stopped for a team or the whole company, with no workaround. If they asked for a person, use employee_request; if you do not know what to do, low_confidence; otherwise prepare a ticket.',
        };
      }
    }
    if (reason === 'overdue' && !related?.sla.overdue) {
      let overdue: TicketView[];
      try {
        overdue = (await turn.sd.listTickets()).filter((t) => t.sla.overdue);
      } catch (err) {
        return failure(turn, 'could not check the deadline', err);
      }
      if (overdue.length === 0) {
        turn.step({ label: 'checked whether a ticket is overdue', detail: 'None is.' });
        return {
          ok: false,
          error: 'None of their tickets is overdue. If they asked for a person, use employee_request.',
        };
      }
      if (overdue.length === 1) related = overdue[0];
    }
    const ticketId = related?.id;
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
  message: z
    .string()
    .min(1)
    .max(1200)
    .describe('Text for the employee, in their language, short and clear, no markdown'),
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

/** What the employee reads. The options are sentences for them to say, so they are not checked. */
export const answerText = (a: Pick<FinalAnswer, 'message' | 'question'>): string =>
  [a.message, a.question ?? ''].join('\n');

const EXPLANATIONS: Record<ClaimKind, string> = {
  false_action: 'no tool did this, so say what really happened (a draft waits for confirmation) or what you can do',
  invented_number: 'no tool returned this number',
  invented_deadline: 'no tool returned this deadline, so leave it out',
};
const explain = (claims: readonly FalseClaim[]): string =>
  `${claims.map((c) => `"${c.excerpt}": ${EXPLANATIONS[c.kind]}.`).join(' ')} Correct it and call reply again.`;

export const reply = createTool({
  id: 'reply',
  description:
    'Delivers the final answer to the employee. ALWAYS call it once, last, in every turn. The decision fields are visible under "why?".',
  inputSchema: ReplyInputSchema,
  execute: async (input, context) => {
    const turn = turnOf(context);
    const answer = toFinalAnswer(input);
    // The model gets one chance to correct itself; after that, the false sentences are cut.
    const claims = turn.refused ? [] : falseClaims(answerText(answer), factsOf(turn));
    if (claims.length > 0) {
      turn.refused = answer;
      turn.recordClaims(claims, 'asked the AI to correct its reply');
      return { ok: false, error: `Not delivered: it says something that is not true. ${explain(claims)}` };
    }
    turn.final = answer;
    return { ok: true };
  },
});

const textsIn = (value: unknown): string[] =>
  value && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : [String(value)];

/** Keeps what the tool answered: a number or a deadline in the reply has to come from somewhere. */
function remembered<T extends { execute?: (input: never, context: never) => Promise<unknown> }>(tool: T): T {
  const run = tool.execute;
  if (!run) return tool;
  const execute = async (input: never, context: never) => {
    const result = await run(input, context);
    turnOf(context).evidence.push(...textsIn(result));
    return result;
  };
  return Object.assign(tool, { execute });
}

export const AGENT_TOOLS = {
  list_tickets: remembered(listTickets),
  get_ticket: remembered(getTicket),
  search_help_center: remembered(searchHelpCenter),
  draft_ticket: remembered(draftTicket),
  draft_ticket_update: remembered(draftTicketUpdate),
  transfer_to_analyst: remembered(transferToAnalyst),
  reply,
};
