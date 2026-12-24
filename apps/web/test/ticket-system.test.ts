import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpApi, createTicketDesk, OPERATION_LEASE_MS } from '@sda/ticket-desk';
import { describe, expect, it, vi } from 'vitest';
import { createFakeTicketApi } from '../../../packages/ticket-desk/test/fake-ticket-api';
import { BasicResponder } from '@/server/agent/basic-responder';
import { LlmResponder } from '@/server/agent/llm/llm-responder';
import { RoutedResponder } from '@/server/agent/routed-responder';
import { agentAccess } from '@/server/agent/types';
import { ConversationService } from '@/server/conversations/service';
import { openAppDatabase } from '@/server/db/open';
import { EnvSchema } from '@/server/env';
import { OperationLogRepository } from '@/server/tickets/operation-log';
import { ticketSystemFrom } from '@/server/tickets/ticket-system';
import { ANA, createConversationRepo, draftsFor, NOW } from './helpers';
import { scriptedModel, type ScriptStep } from './scripted-model';
import { silentLogger } from '@/server/log';

vi.mock('server-only', () => ({}));

const later = (ms: number) => new Date(NOW.getTime() + ms);
const newLog = async () =>
  new OperationLogRepository(await openAppDatabase(`file:${join(mkdtempSync(join(tmpdir(), 'sda-ops-')), 'app.db')}`));

describe('operation log in the database', () => {
  const op = { actorId: 'emp-ana', key: 'draft-1' };

  it('goes from new to uncertain, retry and done', async () => {
    const log = await newLog();
    expect(await log.begin(op, NOW)).toEqual({ state: 'new' });
    expect(await log.begin(op, later(1000))).toEqual({ state: 'busy' });
    await log.uncertain(op);
    expect(await log.begin(op, later(2000))).toEqual({ state: 'retry', firstTriedAt: NOW });
    await log.done(op, 'SD-1');
    await log.uncertain(op);
    await log.forget(op);
    expect(await log.begin(op, later(3000))).toEqual({ state: 'done', ticketId: 'SD-1' });
    expect(await log.begin({ ...op, actorId: 'emp-bruno' }, NOW)).toEqual({ state: 'new' });
  });

  it('takes over an operation whose process stopped, but only once', async () => {
    const log = await newLog();
    await log.begin(op, NOW);
    const at = later(OPERATION_LEASE_MS + 1);
    const states = await Promise.all([log.begin(op, at), log.begin(op, at)]);
    expect(states.map((s) => s.state).sort()).toEqual(['busy', 'retry']);
  });

  it('a refused operation can start again', async () => {
    const log = await newLog();
    await log.begin(op, NOW);
    await log.forget(op);
    expect(await log.begin(op, NOW)).toEqual({ state: 'new' });
  });
});

describe('TICKET_SYSTEM', () => {
  it('uses the built-in service desk by default', () => {
    const e = EnvSchema.parse({});
    expect(e).toMatchObject({ TICKET_SYSTEM: 'builtin', TICKET_API_FEATURES: [], TICKET_NUMBER_PREFIXES: ['#'] });
    expect(ticketSystemFrom(e, 'America/Sao_Paulo').connector.name).toBe('built-in service desk');
  });

  it('http: reads the lists and requires the address', () => {
    const http = { TICKET_SYSTEM: 'http', TICKET_API_URL: 'https://tickets.example.com/api' };
    const e = EnvSchema.parse({ ...http, TICKET_API_FEATURES: 'history, reopen', TICKET_NUMBER_PREFIXES: 'SD-' });
    const { connector, helpCenter } = ticketSystemFrom(e, 'America/Sao_Paulo');
    expect(connector).toMatchObject({ name: 'HTTP API', numberPrefixes: ['SD-'], repeatsSafely: false });
    expect(connector.reopenTicket).toBeDefined();
    expect(connector.transferTicket).toBeUndefined();
    expect(helpCenter).toBeUndefined();

    const problems = (env: object) => EnvSchema.safeParse(env).error?.issues.map((i) => i.path[0]);
    expect(problems({ TICKET_SYSTEM: 'http' })).toEqual(['TICKET_API_URL']);
    expect(problems({ ...http, TICKET_API_FEATURES: 'reopn' })).toEqual(['TICKET_API_FEATURES']);
    expect(problems({ ...http, TICKET_NUMBER_PREFIXES: '.*' })).toEqual(['TICKET_NUMBER_PREFIXES']);
    const production = { ...http, NODE_ENV: 'production' };
    expect(problems(production)).toEqual(['ALLOW_DEMO_SIGN_IN']);
    expect(problems({ ...production, ALLOW_DEMO_SIGN_IN: 'true' })).toBeUndefined();
    expect(problems({ TICKET_SYSTEM: 'jira' })).toEqual(['TICKET_SYSTEM']);
  });

  it('glpi: reads the ids and requires the address and the token', () => {
    const glpi = { TICKET_SYSTEM: 'glpi', GLPI_URL: 'https://glpi.example.com', GLPI_USER_TOKEN: 'abc' };
    const minimum = EnvSchema.parse(glpi);
    expect(minimum).toMatchObject({
      GLPI_CATEGORIES: {},
      GLPI_ANALYST_PROFILES: expect.arrayContaining(['Technician']),
    });
    const { connector } = ticketSystemFrom(minimum, 'America/Sao_Paulo');
    expect(connector).toMatchObject({ name: 'GLPI', numberPrefixes: ['#'], repeatsSafely: false });
    expect(connector.resolveTicket).toBeDefined();
    expect(connector.transferTicket).toBeUndefined();

    const e = EnvSchema.parse({ ...glpi, GLPI_CATEGORIES: 'hardware=5, network_vpn = 7', GLPI_GROUPS: 'N1=3,N2=4' });
    expect(e).toMatchObject({ GLPI_CATEGORIES: { hardware: 5, network_vpn: 7 }, GLPI_GROUPS: { N1: 3, N2: 4 } });
    expect(ticketSystemFrom(e, 'America/Sao_Paulo').connector.transferTicket).toBeDefined();

    const problems = (env: object) => EnvSchema.safeParse(env).error?.issues.map((i) => i.path[0]);
    expect(problems({ TICKET_SYSTEM: 'glpi' })).toEqual(['GLPI_URL', 'GLPI_USER_TOKEN']);
    expect(problems({ ...glpi, GLPI_CATEGORIES: 'printers=5' })).toEqual(['GLPI_CATEGORIES']);
    expect(problems({ ...glpi, GLPI_GROUPS: 'N1=3' })).toEqual(['GLPI_GROUPS']);
    expect(problems({ ...glpi, NODE_ENV: 'production' })).toEqual(['ALLOW_DEMO_SIGN_IN']);
  });
});

describe('chat connected to the system of another company', () => {
  async function setup(script?: ScriptStep[]) {
    const api = createFakeTicketApi();
    const desk = createTicketDesk({ ...createHttpApi(api.options), operations: await newLog(), clock: () => NOW });
    const access = agentAccess(desk);
    const repo = await createConversationRepo();
    const drafts = draftsFor(repo);
    const basic = new BasicResponder(access, drafts);
    const ai = script
      ? new LlmResponder({ name: 'AI', model: scriptedModel(script).model, deps: { serviceDesk: access, drafts } })
      : basic;
    const chat = new ConversationService({
      repo,
      responder: new RoutedResponder(basic, ai, desk.numbers),
      serviceDesk: access,
      drafts,
      clock: () => NOW,
      log: silentLogger,
    });
    const maria = { ...ANA, employeeId: '7', name: 'Maria Lopes', email: 'maria@acme.example' };
    const say = async (text: string) => {
      const { messages } = await chat.sendEmployeeMessage(maria, text);
      return messages.filter((m) => m.role !== 'employee');
    };
    const ticket = await desk.forActor('7').createTicket(
      {
        type: 'INC',
        category: 'hardware',
        title: 'Printer does not print',
        description: 'The printer on the second floor prints blank pages.',
        priority: 'high',
        impact: 'team',
      },
      'seed',
    );
    return { api, say, ticket };
  }

  it('checks, comments and calls an analyst with plain numeric tickets', async () => {
    const { api, say, ticket } = await setup();
    expect(ticket.id).toBe('1000');

    const [status] = await say('What is the status of #1000?');
    expect(status?.blocks).toMatchObject([{ type: 'ticket_card', ticket: { id: '1000' } }]);

    const [howTo] = await say('How do I add information to #1000?');
    expect(howTo?.text).toContain('"#1000: ');

    const [draft] = await say('ticket 1000: it also happens in color');
    expect(draft?.text).toBe('I will add this to #1000 as soon as you confirm.');
    expect(api.events.get('1000') ?? []).toEqual([]);
    await say('yes');
    expect(api.events.get('1000')).toMatchObject([{ body: 'it also happens in color' }]);

    // The system has no transfer: the summary goes to the ticket as information for the analyst.
    await say('Talk to an analyst');
    expect(api.events.get('1000')?.at(-1)).toMatchObject({ body: expect.stringMatching(/^Transferred to N1\. Maria/) });
  });

  const replyWith = (message: string) => ({
    name: 'reply',
    args: { message, intent: 'test', understanding: 'test', confidence: 0.9, reason: 'test' },
  });

  it('the AI cannot make up a number with only digits either', async () => {
    const { say } = await setup([
      { tools: [{ name: 'list_tickets', args: {} }] },
      { tools: [replyWith('Ticket #1000 is open, and #4321 too.')] },
      { tools: [replyWith('You have ticket 1000 about the printer.')] },
    ]);
    const [reply] = await say('Which tickets do I have?');
    expect(reply?.text).toBe('You have ticket 1000 about the printer.');
    expect(reply?.trace?.refusedClaims).toEqual([{ kind: 'invented_number', excerpt: '#4321' }]);
  });

  it('a number inside another one does not count as having seen the similar ticket', async () => {
    const another = {
      name: 'draft_ticket',
      args: {
        type: 'INC',
        category: 'hardware',
        title: 'Printer does not print',
        description: 'The printer on the second floor prints blank pages.',
        impact: 'individual',
        blocks_work: false,
        has_workaround: true,
        same_day_commitment: false,
        is_different_problem: true,
      },
    };
    const { say } = await setup([
      { tools: [replyWith('What does the printer show?')] },
      { tools: [another] },
      { tools: [replyWith('There is an open ticket about it. Is it the same problem?')] },
    ]);
    await say('The printer fails with code 10003');
    const [reply] = await say('It prints blank pages');
    expect(reply?.blocks.some((b) => b.type === 'ticket_draft')).toBe(false);
  });
});
