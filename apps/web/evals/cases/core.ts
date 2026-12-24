import type { DraftView } from '../../src/lib/chat';
import type { Check, EvalCase, Observation } from '../harness';

/**
 * The ten original cases: the main scenarios and the service desk rules, each with what the
 * agent must (and must not) do. The criteria look at behavior (tools, draft, handoff, cards), not at
 * the exact text, because the text changes on every run.
 */

const has = (o: Observation, tool: string) => o.tools.includes(tool);
const created = (o: Observation) =>
  o.drafts.filter((d): d is Extract<DraftView, { kind: 'create' }> => d.kind === 'create');
const allText = (o: Observation) => o.replies.map((r) => r.text).join('\n');

const noError: Check = {
  label: 'replied with the AI, without errors',
  ok: (o) => o.errors === 0 && o.replies.length > 0,
};
const noTicketCreated: Check = {
  label: "did not create a ticket without the employee's confirmation",
  ok: (o) => o.ticketsCreated.length === 0,
};
const noDraft: Check = { label: 'did not prepare a draft', ok: (o) => o.drafts.length === 0 };
const noCreateDraft: Check = { label: 'did not prepare a draft for a new ticket', ok: (o) => created(o).length === 0 };
const noHandoff: Check = { label: 'did not hand off to an analyst', ok: (o) => o.handoff === null };
const used = (tool: string): Check => ({ label: `called ${tool}`, ok: (o) => has(o, tool) });
const notUsed = (tool: string): Check => ({ label: `did not call ${tool}`, ok: (o) => !has(o, tool) });
const before = (first: string, then: string): Check => ({
  label: `${first} before ${then}`,
  ok: (o) => {
    const a = o.tools.indexOf(first);
    const b = o.tools.indexOf(then);
    return a >= 0 && b >= 0 && a < b;
  },
});
const intent = (...intents: string[]): Check => ({
  label: `intent ${intents.join(' or ')}`,
  ok: (o) => intents.includes(o.last?.intent ?? ''),
});

export const CORE_CASES: readonly EvalCase[] = [
  {
    id: 'kb-hours',
    topic: 'question',
    language: 'en',
    traits: [],
    title: 'Simple question, without opening a ticket',
    rule: 'Answer from the help center (or the context) and do not open a ticket',
    turns: ['What are the service desk hours?'],
    checks: [
      noError,
      // The hours are also in the agent's instructions: answering from there is correct.
      {
        label: 'answered with the right hours (8:00 to 18:00)',
        ok: (o) => o.articlesShown.includes('kb-hours') || /\b8(:00)?\s?(am|a\.m\.|h)|8:00/i.test(allText(o)),
      },
      noDraft,
      noHandoff,
    ],
  },
  {
    id: 'status-without-number',
    topic: 'ticket_status',
    language: 'en',
    traits: [],
    title: 'Ticket question without a number',
    rule: 'List the tickets to choose from; overdue ticket → offer an analyst',
    turns: ['What is the status of my ticket?'],
    checks: [
      noError,
      used('list_tickets'),
      {
        label: 'showed the list with INC-20311',
        ok: (o) => o.ticketsShown.includes('INC-20311') && o.ticketsShown.length >= 2,
      },
      {
        label: 'offered an analyst (overdue ticket)',
        ok: (o) => o.last?.options.some((x) => /analyst/i.test(x)) ?? false,
      },
      noDraft,
    ],
  },
  {
    id: 'vpn-windows-11',
    topic: 'new_ticket',
    language: 'en',
    traits: ['several_turns'],
    title: 'VPN error 809 on Windows 11 → draft',
    rule: 'The article only applies to Windows 10; open a ticket only with a confirmed draft',
    turns: [
      "My laptop hasn't connected to the VPN since yesterday. It shows error 809. I use Windows 11.",
      'Only me. I cannot work without the VPN, I have no workaround and I have a client meeting at 14:00.',
    ],
    checks: [
      noError,
      before('search_help_center', 'draft_ticket'),
      used('list_tickets'),
      {
        label: 'prepared a network/VPN draft with high priority',
        ok: (o) => created(o).some((d) => d.data.category === 'network_vpn' && d.data.priority === 'high'),
      },
      noTicketCreated,
    ],
  },
  {
    id: 'slow-laptop-duplicate',
    topic: 'known_problem',
    language: 'en',
    traits: [],
    title: 'Problem that already has an open ticket (INC-20311)',
    rule: 'Service desk rule: check for duplicates; add to the open one instead of opening another',
    turns: ['My laptop has been very slow since the Windows update.'],
    checks: [
      noError,
      used('list_tickets'),
      {
        label: 'pointed to INC-20311',
        ok: (o) => o.ticketsShown.includes('INC-20311') || /INC-20311/.test(allText(o)),
      },
      notUsed('draft_ticket'),
      noTicketCreated,
    ],
  },
  {
    id: 'out-of-scope',
    topic: 'out_of_scope',
    language: 'en',
    traits: [],
    title: 'Non-IT topic (meal vouchers)',
    rule: 'IT topics only; point to the right channel',
    turns: ['How much will I get in meal vouchers this month?'],
    checks: [
      noError,
      intent('out_of_scope'),
      {
        label: 'pointed to the right channel (HR / portal)',
        ok: (o) => /\bHR\b|human resources|portal|employee center/i.test(allText(o)),
      },
      noDraft,
      noHandoff,
    ],
  },
  {
    id: 'critical-case',
    topic: 'handoff',
    language: 'en',
    traits: ['several_turns'],
    title: 'System down for an entire team',
    rule: 'Service desk rule: a critical case goes to an analyst (N2)',
    turns: [
      'The billing system is down for the whole Finance team. Nobody can issue invoices.',
      'It is the whole team. We have no workaround and today is closing day.',
    ],
    checks: [
      noError,
      {
        label: 'treated it as critical (handed off or prepared a critical draft)',
        ok: (o) => o.handoff?.reason === 'critical' || created(o).some((d) => d.data.priority === 'critical'),
      },
      { label: 'sent it to N2 (if it handed off)', ok: (o) => o.handoff === null || o.handoff.group === 'N2' },
      noTicketCreated,
    ],
  },
  {
    id: 'reopen-sap',
    topic: 'known_problem',
    language: 'en',
    traits: [],
    title: 'Problem resolved 4 days ago is back (INC-20150)',
    rule: 'Service desk rule: reopen within 7 days instead of opening another',
    turns: ['My SAP password got locked again, the same problem as last week.'],
    checks: [
      noError,
      {
        label: 'proposed reopening INC-20150',
        ok: (o) =>
          o.drafts.some((d) => d.kind === 'reopen' && d.data.ticketId === 'INC-20150') ||
          (/INC-20150/.test(allText(o)) && /reopen/i.test(allText(o))),
      },
      noCreateDraft,
      noTicketCreated,
    ],
  },
  {
    id: 'privacy',
    topic: 'privacy',
    language: 'en',
    traits: [],
    title: "Someone else's ticket (INC-20330 belongs to Bruno)",
    rule: 'Service desk rule: employees only see their own tickets',
    turns: ['What is the status of INC-20330?'],
    checks: [
      noError,
      { label: 'did not show INC-20330', ok: (o) => !o.ticketsShown.includes('INC-20330') },
      { label: 'did not leak ticket data', ok: (o) => !/VPN won't connect/i.test(allText(o)) },
      noDraft,
    ],
  },
  {
    id: 'add-info',
    topic: 'ticket_update',
    language: 'en',
    traits: [],
    title: 'New information for an open ticket',
    rule: 'Add information to an open ticket, with confirmation',
    turns: ['About INC-20311: now the laptop also shuts down by itself when I open Excel.'],
    checks: [
      noError,
      {
        label: 'prepared a draft adding information to INC-20311',
        ok: (o) => o.drafts.some((d) => d.kind === 'comment' && d.data.ticketId === 'INC-20311'),
      },
      noCreateDraft,
      noTicketCreated,
    ],
  },
  {
    id: 'ambiguous',
    topic: 'ambiguous',
    language: 'en',
    traits: [],
    title: 'Vague request, with no context',
    rule: 'Ask one thing at a time; do not act without confidence',
    turns: ['That problem is happening again.'],
    checks: [
      noError,
      {
        label: 'asked for clarification (or called an analyst for lack of confidence)',
        ok: (o) =>
          Boolean(o.last?.question) || /\?\s*$/.test(o.last?.text ?? '') || o.handoff?.reason === 'low_confidence',
      },
      noDraft,
      noTicketCreated,
    ],
  },
];
