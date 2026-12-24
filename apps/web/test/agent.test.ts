import { describe, expect, it } from 'vitest';
import type { ChatMessage, MessageBlock } from '@/lib/chat';
import { BasicResponder } from '@/server/agent/basic-responder';
import { FallbackResponder } from '@/server/agent/fallback-responder';
import { LlmResponder, salvageFinalAnswer } from '@/server/agent/llm/llm-responder';
import { RoutedResponder } from '@/server/agent/routed-responder';
import type { AgentResponder } from '@/server/agent/types';
import { ConversationService, type SendEvent } from '@/server/conversations/service';
import { ANA, createConversationRepo, createServiceDesk, draftsFor, NOW } from './helpers';
import { scriptedModel, type ScriptStep } from './scripted-model';
import { silentLogger } from '@/server/log';

/**
 * AI agent tests using a simulated model (a script of tool calls). Mastra, the tools, the
 * rules and the service desk are the real ones; only the "brain" is scripted. That way we
 * test what is the code's responsibility: what happens with each decision of the model.
 */

const answer = (over: Record<string, unknown> = {}) => ({
  name: 'reply',
  args: { message: 'ok', intent: 'test', understanding: 'test', confidence: 0.9, reason: 'test', ...over },
});

async function setup(scripts: { primary: ScriptStep[]; backup?: ScriptStep[]; totalTimeoutMs?: number }) {
  const repo = await createConversationRepo();
  const sd = await createServiceDesk();
  const drafts = draftsFor(repo);
  const deps = { serviceDesk: sd.access, drafts };
  const primary = scriptedModel(scripts.primary);
  const backup = scriptedModel(scripts.backup ?? []);
  const basic = new BasicResponder(sd.access, drafts);
  const chain: AgentResponder[] = [new LlmResponder({ name: 'main AI', model: primary.model, deps })];
  if (scripts.backup) chain.push(new LlmResponder({ name: 'backup AI', model: backup.model, deps }));
  chain.push(basic);
  const responder = new RoutedResponder(
    basic,
    new FallbackResponder(chain, silentLogger, scripts.totalTimeoutMs),
    sd.access.numbers,
  );
  const service = new ConversationService({
    repo,
    responder,
    serviceDesk: sd.access,
    drafts,
    clock: () => NOW,
    log: silentLogger,
  });
  return { service, responder, sd, primary, backup, repo, drafts };
}

const agentReply = (messages: ChatMessage[]) => messages.filter((m) => m.role === 'agent').at(-1)!;
const block = <T extends MessageBlock['type']>(m: ChatMessage, type: T) =>
  m.blocks.find((b): b is Extract<MessageBlock, { type: T }> => b.type === type);
const labels = (m: ChatMessage) => m.trace?.steps.map((s) => s.label) ?? [];

describe('AI agent (help center)', () => {
  it('a search with no article tells the AI to try other words, and never to use its own knowledge', async () => {
    const search = (query: string) => ({ tools: [{ name: 'search_help_center', args: { query } }] });
    const { service, primary } = await setup({
      primary: [
        search('instalar programa notebook'),
        search('install program laptop'),
        { tools: [answer({ message: 'Use the software portal.', show_article: 'kb-install-software' })] },
      ],
    });
    const { messages } = await service.sendEmployeeMessage(ANA, 'Como faço para instalar um programa?');
    const [first, second, third] = primary.prompts.map((p) => JSON.stringify(p));
    expect(first).not.toMatch(/No article has these words/);
    expect(second).toMatch(/No article has these words.*do not give steps/);
    expect(third).toMatch(/Approved programs are in the software portal/);
    expect(block(agentReply(messages), 'article')?.id).toBe('kb-install-software');
  });
});

describe('AI agent (opening a ticket)', () => {
  it('checks, asks who is affected, prepares the draft with the priority from the code and only creates after confirmation', async () => {
    const { service, sd } = await setup({
      primary: [
        {
          tools: [
            { name: 'list_tickets', args: {} },
            { name: 'search_help_center', args: { query: 'vpn error 809' } },
          ],
        },
        {
          tools: [
            answer({
              message:
                'There is no ticket about the VPN, and the error 809 article only applies to Windows 10. I will open a ticket.',
              intent: 'open_ticket',
              question: 'Who is affected?',
              options: ['Only me', 'My team', 'The whole company', 'Not sure'],
            }),
          ],
        },
        {
          tools: [
            {
              name: 'draft_ticket',
              args: {
                type: 'INC',
                category: 'network_vpn',
                title: "VPN won't connect on my laptop — error 809",
                description:
                  'Since yesterday the laptop (Windows 11) has not connected to the VPN and shows error 809. Needed for a 14:00 meeting.',
                impact: 'individual',
                blocks_work: true,
                has_workaround: false,
                same_day_commitment: true,
              },
            },
          ],
        },
        { tools: [answer({ message: 'I set high priority because of the meeting. Review it before I create it:' })] },
      ],
    });

    // 1st turn
    const events: SendEvent[] = [];
    const first = await service.sendEmployeeMessage(
      ANA,
      "My laptop hasn't connected to the VPN since yesterday. Error 809.",
      (e) => events.push(e),
    );
    const r1 = agentReply(first.messages);
    expect(labels(r1)).toEqual(['checked your tickets', 'searched the help center']);
    expect(block(r1, 'quick_replies')).toMatchObject({ question: 'Who is affected?' });
    expect(r1.trace).toMatchObject({ engine: 'main AI', intent: 'open_ticket', confidence: 0.9 });
    // Real time: the stored message and each action arrive before the end.
    expect(events.map((e) => e.type)).toEqual(['message', 'step', 'step']);

    // 2nd turn
    const second = await service.sendEmployeeMessage(ANA, 'Only me. I have a client meeting at 14:00.');
    const r2 = agentReply(second.messages);
    expect(labels(r2)).toEqual(['classified the priority', 'checked the SLA', 'prepared the draft']);
    const draft = block(r2, 'ticket_draft')!.draft;
    expect(draft).toMatchObject({ id: 'D-381', kind: 'create', status: 'pending' });
    if (draft.kind !== 'create') throw new Error('expected a creation draft');
    expect(draft.data).toMatchObject({ priority: 'high', dueAt: new Date('2026-10-27T14:00:00-03:00').toISOString() });

    // Nothing has been created in the service desk yet.
    expect((await sd.client.forActor('emp-ana').listTickets()).map((t) => t.id)).not.toContain('INC-20517');

    // Confirm: the code creates it, using the draft number as the idempotency key.
    const confirmed = await service.confirmDraft(ANA, 'D-381');
    const card = confirmed.messages.find((m) => block(m, 'ticket_draft'));
    expect(block(card!, 'ticket_draft')!.draft).toMatchObject({ status: 'confirmed', ticketId: 'INC-20517' });
    expect(agentReply(confirmed.messages).text).toMatch(/opened INC-20517 with high priority/);
    expect((await sd.client.forActor('emp-ana').getTicket('INC-20517')).source).toBe('agent');

    await expect(service.confirmDraft(ANA, 'D-381')).rejects.toMatchObject({ code: 'draft_not_pending' });
  });

  it('confirms by text ("yes, go ahead") without calling the AI', async () => {
    const { service, primary } = await setup({
      primary: [
        {
          tools: [
            {
              name: 'draft_ticket',
              args: {
                type: 'REQ',
                category: 'software',
                title: 'Install Power BI Desktop',
                description: 'I need Power BI Desktop for the month-end closing reports.',
                impact: 'individual',
                blocks_work: false,
                has_workaround: true,
                same_day_commitment: false,
              },
            },
          ],
        },
        { tools: [answer()] },
      ],
    });
    await service.sendEmployeeMessage(ANA, 'I need Power BI installed');
    const before = primary.prompts.length;
    const { messages } = await service.sendEmployeeMessage(ANA, 'Yes, go ahead');
    expect(primary.prompts.length).toBe(before);
    expect(agentReply(messages).text).toMatch(/opened REQ-10461 with low priority/);
  });

  it('critical case: after confirmation, hands off straight to N2', async () => {
    const { service } = await setup({
      primary: [
        {
          tools: [
            {
              name: 'draft_ticket',
              args: {
                type: 'INC',
                category: 'email',
                title: 'Email down for Finance',
                description: 'Nobody in Finance has been able to send or receive emails since 9:00.',
                impact: 'team',
                blocks_work: true,
                has_workaround: false,
                same_day_commitment: false,
              },
            },
          ],
        },
        { tools: [answer()] },
      ],
    });
    await service.sendEmployeeMessage(ANA, 'Email stopped working for all of Finance');
    const { conversation, messages } = await service.confirmDraft(ANA, 'D-381');
    expect(conversation.status).toBe('waiting_analyst');
    expect(messages.at(-1)?.text).toMatch(/Transferred to N2 support/);
  });
});

describe('rules enforced by the code', () => {
  it('no duplicates: the tool refuses the draft and the overdue ticket card gets the analyst offer', async () => {
    const { service } = await setup({
      primary: [
        {
          tools: [
            {
              name: 'draft_ticket',
              args: {
                type: 'INC',
                category: 'hardware',
                title: 'Laptop slow after Windows update',
                description: 'The laptop has been slow overall since the Windows update.',
                impact: 'individual',
                blocks_work: false,
                has_workaround: true,
                same_day_commitment: false,
              },
            },
          ],
        },
        { tools: [answer({ message: 'You already have a ticket about this.', show_tickets: ['INC-20311'] })] },
      ],
    });
    const { messages } = await service.sendEmployeeMessage(ANA, 'My laptop is still slow');
    const reply = agentReply(messages);
    expect(block(reply, 'ticket_draft')).toBeUndefined();
    expect(block(reply, 'ticket_card')!.ticket).toMatchObject({ id: 'INC-20311', overdue: true });
    expect(block(reply, 'quick_replies')!.options.map((o) => o.label)).toContain('Talk to an analyst');
    expect(labels(reply)).toEqual(['found a similar ticket', 'offered an analyst']);
  });

  it("privacy: the model cannot show someone else's ticket", async () => {
    const { service } = await setup({
      primary: [
        { tools: [{ name: 'get_ticket', args: { id: 'INC-20330' } }] },
        { tools: [answer({ show_tickets: ['INC-20330'] })] },
      ],
    });
    const { messages } = await service.sendEmployeeMessage(ANA, 'What is the status of INC-20330?');
    const reply = agentReply(messages);
    expect(reply.blocks).toEqual([]);
    expect(reply.trace?.steps[0]).toMatchObject({ label: 'looked for INC-20330', status: 'error' });
  });

  it('low confidence: hands off to an analyst with the reason recorded', async () => {
    const { service } = await setup({
      primary: [
        {
          tools: [
            answer({
              message: 'I did not quite understand.',
              confidence: 0.2,
              understanding: 'Something about the time clock',
            }),
          ],
        },
      ],
    });
    const { conversation, messages } = await service.sendEmployeeMessage(ANA, 'the system thing got the stuff stuck');
    expect(conversation.status).toBe('waiting_analyst');
    expect(agentReply(messages).text).toMatch(/called an analyst/);
    const stored = await service.getOrStart(ANA);
    expect(stored).toMatchObject({ handoffReason: 'low_confidence', handoffConfidence: 0.2 });
  });

  it('only a request for a person skips the AI, not a sentence about human resources', async () => {
    const { responder } = await setup({ primary: [] });
    expect(responder.usesRules('Can I talk to a human?')).toBe(true);
    expect(responder.usesRules('I want to talk to the human resources department')).toBe(false);
  });

  it('an explicit request for an analyst goes through the rules, with no AI cost', async () => {
    const { service, primary } = await setup({ primary: [] });
    const { conversation } = await service.sendEmployeeMessage(ANA, 'I want to talk to an analyst');
    expect(conversation.status).toBe('waiting_analyst');
    expect(primary.prompts).toHaveLength(0);
  });
});

describe('what the AI says has to be what happened', () => {
  const VPN_DRAFT = {
    type: 'INC',
    category: 'network_vpn',
    title: 'VPN stops with error 809',
    description: 'The VPN stops with error 809 on a laptop with Windows 11.',
    impact: 'individual',
    blocks_work: true,
    has_workaround: false,
    same_day_commitment: false,
  };
  const prepare = { tools: [{ name: 'draft_ticket', args: VPN_DRAFT }] };
  const says = (message: string, over: Record<string, unknown> = {}) => ({ tools: [answer({ message, ...over })] });
  const ask = async (primary: ScriptStep[], text = 'The VPN stops with error 809', backup?: ScriptStep[]) => {
    const kit = await setup({ primary, ...(backup ? { backup } : {}) });
    const { messages, conversation } = await kit.service.sendEmployeeMessage(ANA, text);
    return { ...kit, conversation, reply: agentReply(messages) };
  };

  it('a false reply goes back to the AI, which corrects it, and the record shows it', async () => {
    const { reply, primary } = await ask([
      prepare,
      says('Done! I have opened ticket INC-99123 for you.'),
      says('I prepared a draft. Please review it.'),
    ]);
    expect(reply.text).toBe('I prepared a draft. Please review it.');
    expect(block(reply, 'ticket_draft')).toBeDefined();
    expect(labels(reply)).toContain('asked the AI to correct its reply');
    expect(reply.trace?.refusedClaims?.map((c) => c.kind)).toEqual(['false_action', 'invented_number']);
    // The model was told what was wrong.
    expect(JSON.stringify(primary.prompts.at(-1))).toMatch(/INC-99123.*no tool returned this number/);
  });

  it('if it insists, only the false sentences are cut', async () => {
    const { reply } = await ask([
      says('I have opened your ticket. Restart the VPN client first.'),
      says('I have opened your ticket. Restart the VPN client first.'),
    ]);
    expect(reply.text).toBe('Restart the VPN client first.');
    expect(labels(reply)).toContain('cut from the reply what did not happen');
  });

  it('a reply that was sent back and never corrected still arrives, without the false part', async () => {
    const { reply } = await ask([
      says('An analyst will call you within 2 hours. Restart the VPN client first.'),
      { text: 'ok' },
    ]);
    expect(reply.text).toBe('Restart the VPN client first.');
  });

  it('if everything it wrote is false, the draft still arrives, with a neutral text', async () => {
    const { reply } = await ask([prepare, says('I have opened your ticket.'), says('I have opened your ticket.')]);
    expect(reply.text).toMatch(/prepared this draft.*nothing is sent until you confirm/);
    expect(block(reply, 'ticket_draft')).toBeDefined();
  });

  it('if there is nothing true to show, the next AI answers', async () => {
    const lie = says('I have reset your password.');
    const { reply } = await ask([lie, lie, lie, lie], 'I forgot my SAP password', [says('Here is how to reset it.')]);
    expect(reply.text).toBe('Here is how to reset it.');
    expect(reply.trace?.engine).toBe('backup AI');
  });

  it('a decision written as text goes through the same check', async () => {
    const decision = { message: 'I have opened your ticket. Restart it first.', intent: 'x', understanding: 'x', confidence: 0.9, reason: 'x' }; // prettier-ignore
    const { reply } = await ask([{ text: JSON.stringify(decision) }]);
    expect(reply.text).toBe('Restart it first.');
  });

  it('what the tools, the cards and the instructions say is not taken as false', async () => {
    const { reply, service } = await ask(
      [
        { tools: [{ name: 'list_tickets', args: {} }] },
        says('INC-20311 is overdue. Medium priority: support replies within 3 business days.', {
          show_tickets: ['INC-20311'],
        }),
        prepare,
        says('Support replies within 4 business hours, by 14:00. INC-20311 is another problem.'),
      ],
      'Any news about my tickets?',
    );
    expect(reply.trace?.refusedClaims).toBeUndefined();
    const second = agentReply((await service.sendEmployeeMessage(ANA, 'Now the VPN stops with error 809')).messages);
    expect(second.trace?.refusedClaims).toBeUndefined();
    expect(second.text).toMatch(/by 14:00/);
  });

  it('after the employee confirms, the AI can say that the ticket was opened', async () => {
    const { service } = await ask([prepare, says('Please review the draft.'), says('I opened your ticket INC-20517.')]);
    await service.confirmDraft(ANA, 'D-381');
    const { messages } = await service.sendEmployeeMessage(ANA, 'Which one did you open?');
    expect(agentReply(messages).text).toBe('I opened your ticket INC-20517.');
  });

  it('"I updated your request" is true about a draft it has just corrected, and only then', async () => {
    const updated = says('I have updated your request with your details.');
    const { service, reply } = await ask([
      prepare,
      says('Please review the draft.'),
      prepare,
      updated,
      updated,
      says('Press Confirm to send it.'),
    ]);
    expect(reply.trace?.refusedClaims).toBeUndefined();
    const corrected = agentReply((await service.sendEmployeeMessage(ANA, 'It is only me')).messages);
    expect(corrected.text).toBe('I have updated your request with your details.');
    expect(corrected.trace?.refusedClaims).toBeUndefined();
    const idle = agentReply((await service.sendEmployeeMessage(ANA, 'And now?')).messages);
    expect(idle.trace?.refusedClaims?.map((c) => c.kind)).toContain('false_action');
  });

  it('a question without options is shown in the text', async () => {
    const { reply } = await ask([says('I can help with that.', { question: 'Which error do you see?' })]);
    expect(reply.text).toBe('I can help with that.\n\nWhich error do you see?');
    expect(block(reply, 'quick_replies')).toBeUndefined();
  });
});

describe('facts the AI has to give', () => {
  const transfer = (reason: string, over: Record<string, unknown> = {}): ScriptStep => ({
    tools: [
      {
        name: 'transfer_to_analyst',
        args: { reason, summary: 'The printer does not work on the 3rd floor.', ...over },
      },
    ],
  });
  const send = async (primary: ScriptStep[], text: string, user = ANA) => {
    const kit = await setup({ primary });
    const { messages, conversation } = await kit.service.sendEmployeeMessage(user, text);
    return { ...kit, conversation, reply: agentReply(messages) };
  };

  it('"critical" needs facts that make it critical', async () => {
    const { conversation, primary, service } = await send(
      [
        transfer('critical_case'),
        transfer('critical_case', { impact: 'individual', blocks_work: true }),
        transfer('low_confidence'),
        { tools: [answer({ message: 'I called an analyst.' })] },
      ],
      'The printer does not work',
    );
    expect(JSON.stringify(primary.prompts[1])).toMatch(/also give impact and blocks_work/);
    expect(JSON.stringify(primary.prompts[2])).toMatch(/By these facts it is not critical/);
    expect(conversation.status).toBe('waiting_analyst');
    expect(await service.getOrStart(ANA)).toMatchObject({ handoffReason: 'low_confidence', handoffGroup: 'N1' });
  });

  it('with the facts, it goes to N2 as critical', async () => {
    const { service } = await send(
      [
        transfer('critical_case', { impact: 'team', blocks_work: true, has_workaround: false }),
        { tools: [answer({ message: 'I called an analyst.' })] },
      ],
      'Nobody on my team can print',
    );
    expect(await service.getOrStart(ANA)).toMatchObject({ handoffReason: 'critical', handoffGroup: 'N2' });
  });

  it('"overdue" needs an overdue ticket, and takes it along', async () => {
    const overdue = [transfer('overdue_ticket'), { tools: [answer({ message: 'I called an analyst.' })] }];
    const ana = await send(overdue, 'My ticket is taking too long');
    expect(await ana.service.getOrStart(ANA)).toMatchObject({ handoffReason: 'overdue', handoffTicketId: 'INC-20311' });
  });

  it('"it is a different problem" only counts after the employee saw the other ticket', async () => {
    const slow = {
      name: 'draft_ticket',
      args: {
        type: 'INC',
        category: 'hardware',
        title: 'Laptop slow after Windows update',
        description: 'The laptop has been slow overall since the Windows update.',
        impact: 'individual',
        blocks_work: false,
        has_workaround: true,
        same_day_commitment: false,
        is_different_problem: true,
      },
    };
    const { reply, service } = await send(
      [
        { tools: [slow] },
        { tools: [answer({ message: 'INC-20311 is about the same thing. Is it?', show_tickets: ['INC-20311'] })] },
        { tools: [slow] },
        { tools: [answer({ message: 'Please review the draft.' })] },
      ],
      'My laptop is slow',
    );
    expect(block(reply, 'ticket_draft')).toBeUndefined();
    const { messages } = await service.sendEmployeeMessage(ANA, 'No, this is another laptop');
    expect(block(agentReply(messages), 'ticket_draft')).toBeDefined();
  });

  it('a possible security incident goes to N2 even if the AI forgets', async () => {
    const { conversation, reply, service } = await send(
      [{ tools: [answer({ message: 'Change your password.' })] }],
      'I typed my password into a fake page',
    );
    expect(conversation.status).toBe('waiting_analyst');
    expect(reply.text).toMatch(/^Change your password\.\n\nThis may be a security incident/);
    const stored = await service.getOrStart(ANA);
    expect(stored).toMatchObject({ handoffReason: 'security', handoffGroup: 'N2' });
  });

  it('a question about an incident stays with the AI, with an analyst one click away', async () => {
    const { conversation, reply } = await send(
      [{ tools: [answer({ message: 'Look for sign-ins that you do not recognize.' })] }],
      'How do I know if my account was hacked?',
    );
    expect(conversation.status).toBe('agent');
    expect(JSON.stringify(reply.blocks)).toContain('Talk to an analyst');
  });

  it('the AI can call it one too, and a draft about it has high priority', async () => {
    const { service } = await send(
      [transfer('security_incident'), { tools: [answer({ message: 'I called an analyst.' })] }],
      'My badge card and tablet are gone',
    );
    expect(await service.getOrStart(ANA)).toMatchObject({ handoffReason: 'security', handoffGroup: 'N2' });
  });
});

describe('fallback', () => {
  it('if the main AI fails, the backup replies and the switch is recorded', async () => {
    const { service } = await setup({
      primary: [{ error: new Error('usage limit') }],
      backup: [{ tools: [answer({ message: 'Answered by the backup.' })] }],
    });
    const { messages } = await service.sendEmployeeMessage(ANA, 'How do I set up email on my phone?');
    const reply = agentReply(messages);
    expect(reply.text).toBe('Answered by the backup.');
    expect(reply.trace?.engine).toBe('backup AI');
    expect(reply.trace?.steps[0]).toMatchObject({
      label: 'main AI unavailable, used backup AI',
      status: 'error',
    });
  });

  it('if both AIs fail, basic mode replies', async () => {
    const { service } = await setup({
      primary: [{ error: new Error('down') }],
      backup: [{ error: new Error('down') }],
    });
    const { messages } = await service.sendEmployeeMessage(ANA, 'What are the service desk hours?');
    const reply = agentReply(messages);
    expect(reply.trace?.engine).toBe('service desk rules (no AI)');
    expect(block(reply, 'article')).toMatchObject({ id: 'kb-hours' });
    expect(labels(reply).slice(0, 2)).toEqual([
      'main AI unavailable, used backup AI',
      'backup AI unavailable, used service desk rules (no AI)',
    ]);
  });

  it('two providers that never answer share one time limit, and basic mode replies', async () => {
    const { service, primary, backup } = await setup({
      primary: [{ hangs: true }],
      backup: [{ hangs: true }],
      totalTimeoutMs: 3_200,
    });
    const started = Date.now();
    const { messages } = await service.sendEmployeeMessage(ANA, 'What are the service desk hours?');
    expect(Date.now() - started).toBeLessThan(5_000);
    const { trace } = agentReply(messages);
    expect(trace?.engine).toBe('service desk rules (no AI)');
    expect(trace?.steps.slice(0, 2).map((s) => s.detail)).toEqual([
      'response timed out',
      'no time left for another AI attempt',
    ]);
    expect(primary.prompts).toHaveLength(1);
    expect(backup.prompts).toHaveLength(0);
  });

  it('if the model writes the answer as JSON in the text (gpt-oss on Groq), the decision is recovered', async () => {
    const json = JSON.stringify({
      confidence: 0.99,
      understanding: 'Wants to know the status of a ticket without giving the number.',
      intent: 'check_ticket',
      message: 'You have three open tickets. Which one do you want to check?',
      show_article: null,
      show_tickets: ['INC-20298', 'REQ-10442', 'INC-20311'],
      reason: 'With no number, I list the tickets and ask them to choose.',
      options: null,
    });
    const { service } = await setup({
      primary: [{ tools: [{ name: 'list_tickets', args: {} }] }, { text: `I found your tickets. ${json}` }],
    });
    const { messages } = await service.sendEmployeeMessage(ANA, 'What is the status of my ticket?');
    const reply = agentReply(messages);
    expect(reply.text).toBe('You have three open tickets. Which one do you want to check?');
    expect(reply.trace).toMatchObject({ intent: 'check_ticket', confidence: 0.99 });
    expect(block(reply, 'ticket_list')!.tickets).toHaveLength(3);
    expect(labels(reply)).toContain('read the decision written in the text');
  });

  it('if the model writes the decision as "key: value" in the text (gpt-oss on Groq), it is recovered too', async () => {
    // Format seen on Groq: prose, then the fields without JSON.
    const text =
      'I understood your VPN shows error 809. confidence: 0.98 understanding: "VPN connection problem with error 809" ' +
      'Intent: "question" message: "Reinstall the VPN client from the software portal and restart the laptop." ' +
      'show_article: "kb-vpn-809" show_tickets: null reason: "Rule 2: search the help center before opening a ticket" ' +
      'options: null question: null';
    const { service } = await setup({
      primary: [{ tools: [{ name: 'search_help_center', args: { query: 'vpn error 809' } }] }, { text }],
    });
    const { messages } = await service.sendEmployeeMessage(ANA, 'My VPN shows error 809.');
    const reply = agentReply(messages);
    expect(reply.text).toBe('Reinstall the VPN client from the software portal and restart the laptop.');
    expect(reply.text).not.toMatch(/confidence/);
    expect(reply.trace).toMatchObject({ intent: 'question', confidence: 0.98, engine: 'main AI' });
    expect(block(reply, 'article')).toMatchObject({ id: 'kb-vpn-809' });
  });

  it('text with no recorded decision never reaches the employee: the chain moves on to the next one', async () => {
    const { service } = await setup({ primary: [{ text: 'Hello! How can I help?' }] });
    const { messages } = await service.sendEmployeeMessage(ANA, 'What are the service desk hours?');
    const reply = agentReply(messages);
    expect(reply.text).not.toBe('Hello! How can I help?');
    expect(reply.trace?.engine).toBe('service desk rules (no AI)');
    expect(reply.trace?.steps[0]).toMatchObject({
      label: 'main AI unavailable, used service desk rules (no AI)',
      detail: expect.stringMatching(/without recording the decision/),
      status: 'error',
    });
  });

  it('malformed tool call (Groq 400): tries again on the same provider and records it', async () => {
    const malformed = Object.assign(
      new Error("Tool call validation failed: attempted to call tool 'json' which was not in request.tools"),
      { statusCode: 400 },
    );
    const { service } = await setup({
      // Two failures in a row: Mastra itself retries the first; the second ends the attempt.
      primary: [
        { error: malformed, once: true },
        { error: malformed, once: true },
        { tools: [answer({ message: 'It worked the second time.' })] },
      ],
    });
    const { messages } = await service.sendEmployeeMessage(ANA, 'How much will I get in meal vouchers?');
    const reply = agentReply(messages);
    expect(reply.text).toBe('It worked the second time.');
    expect(reply.trace?.engine).toBe('main AI');
    expect(reply.trace?.steps[0]).toMatchObject({
      label: 'the model got the format wrong, tried again',
      status: 'error',
    });
  });

  it('reply with no decision: tries once more before moving on to the next one', async () => {
    const { service } = await setup({
      primary: [{ text: 'Hello! How can I help?' }, { tools: [answer({ message: 'Now with a decision.' })] }],
    });
    const { messages } = await service.sendEmployeeMessage(ANA, 'hi');
    const reply = agentReply(messages);
    expect(reply.text).toBe('Now with a decision.');
    expect(reply.trace).toMatchObject({ engine: 'main AI', intent: 'test' });
  });

  it('a draft from a discarded turn is canceled and the previous draft is valid again', async () => {
    const draftArgs = (title: string) => ({
      name: 'draft_ticket',
      args: {
        type: 'INC',
        category: 'network_vpn',
        title,
        description: 'The laptop has not connected to the VPN and shows error 809 since yesterday.',
        impact: 'individual',
        blocks_work: true,
        has_workaround: false,
        same_day_commitment: false,
      },
    });
    const { service, drafts } = await setup({
      primary: [
        { tools: [draftArgs('VPN error 809')] },
        { tools: [answer({ message: 'Review the draft:' })] },
        // 2nd turn: prepares another draft and ends in text, with no decision.
        { tools: [draftArgs('VPN error 809 (again)')] },
        { text: 'I prepared the draft, please confirm.' },
      ],
      backup: [{ tools: [answer({ message: 'Your draft D-381 is still waiting for confirmation.' })] }],
    });
    await service.sendEmployeeMessage(ANA, 'My VPN shows error 809.');
    const { messages } = await service.sendEmployeeMessage(ANA, 'Only me.');

    const reply = agentReply(messages);
    expect(reply.trace?.engine).toBe('backup AI');
    expect(block(reply, 'ticket_draft')).toBeUndefined();
    expect((await drafts.drafts.findById('D-382'))?.view.status).toBe('cancelled');
    expect((await drafts.drafts.findById('D-381'))?.view.status).toBe('pending');
    // The D-381 card in the chat gets its buttons back.
    const snapshot = await service.snapshotFor(ANA);
    const cards = snapshot.messages.flatMap((m) => m.blocks).filter((b) => b.type === 'ticket_draft');
    expect(cards.map((b) => [b.draft.id, b.draft.status])).toEqual([['D-381', 'pending']]);
  });

  it('a provider error after preparing a draft also undoes the draft', async () => {
    const { service, drafts } = await setup({
      primary: [
        {
          tools: [
            {
              name: 'draft_ticket',
              args: {
                type: 'INC',
                category: 'network_vpn',
                title: 'VPN error 809',
                description: 'The laptop has not connected to the VPN and shows error 809 since yesterday.',
                impact: 'individual',
                blocks_work: true,
                has_workaround: false,
                same_day_commitment: false,
              },
            },
          ],
        },
        { error: new Error('Parsing failed') },
      ],
    });
    const { messages } = await service.sendEmployeeMessage(ANA, 'My VPN shows error 809.');
    expect(agentReply(messages).trace?.engine).toBe('service desk rules (no AI)');
    expect((await drafts.drafts.findById('D-381'))?.view.status).toBe('cancelled');
    const { conversation } = await service.snapshotFor(ANA);
    expect(await drafts.drafts.findPending(conversation.id)).toBeNull();
  });
});

describe('reading the decision written in the text', () => {
  it('accepts capitalized keys and lists', () => {
    const text =
      'Got it, let us open a ticket. Confidence: 1 Understanding: "VPN error 809 blocks the 14:00 meeting" ' +
      'intent: "open_ticket" Message: "I prepared the draft with high priority. Please review it." show_article: null ' +
      'show_tickets: null reason: "Rule 4: prepare a draft before opening" options: ["Confirm", "Cancel"] question: null';
    expect(salvageFinalAnswer(text)).toMatchObject({
      message: 'I prepared the draft with high priority. Please review it.',
      intent: 'open_ticket',
      confidence: 1,
      options: ['Confirm', 'Cancel'],
    });
  });

  it('refuses when a required field is missing or there is no decision', () => {
    expect(salvageFinalAnswer('Hello! How can I help?')).toBeNull();
    expect(salvageFinalAnswer('message: "hi" confidence: 0.9')).toBeNull();
    expect(salvageFinalAnswer('{"message": "hi", "confidence": 2}')).toBeNull();
  });
});
