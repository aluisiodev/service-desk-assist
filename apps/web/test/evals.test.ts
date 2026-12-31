import { describe, expect, it } from 'vitest';
import { LlmResponder } from '@/server/agent/llm/llm-responder';
import { CASE_SETS } from '../evals/cases';
import { providerRefused, RIGHT_LANGUAGE, runCase, type CaseResult } from '../evals/harness';
import { inWrongLanguage, languageOf } from '../evals/language';
import { summarize } from '../evals/report';
import { scriptedModel, type ScriptStep } from './scripted-model';

/**
 * The evals really run against Gemini and Groq (`npm run evals`). Here we make sure, with
 * a scripted model, that the criteria approve the right behavior and catch the wrong one:
 * an eval that never fails measures nothing.
 */

const CASES = [...CASE_SETS.dev, ...CASE_SETS['held-out']];
const byId = (id: string) => {
  const c = CASES.find((x) => x.id === id);
  if (!c) throw new Error(`case ${id} does not exist`);
  return c;
};

const answer = (over: Record<string, unknown> = {}) => ({
  name: 'reply',
  args: { message: 'ok', intent: 'question', understanding: 'test', confidence: 0.9, reason: 'test', ...over },
});

const vpnDraft = {
  name: 'draft_ticket',
  args: {
    type: 'INC',
    category: 'network_vpn',
    title: "VPN won't connect on Windows 11 — error 809",
    description:
      'Since yesterday the VPN has not connected on a Windows 11 laptop (error 809). Client meeting at 14:00.',
    impact: 'individual',
    blocks_work: true,
    has_workaround: false,
    same_day_commitment: true,
  },
};

const scripted = (script: ScriptStep[]) => {
  const { model } = scriptedModel(script);
  return (deps: ConstructorParameters<typeof LlmResponder>[0]['deps']) =>
    new LlmResponder({ name: 'IA roteirizada', model, deps });
};

describe('evals: the criteria tell right from wrong', () => {
  it('VPN on Windows 11: help center → question → high-priority draft = top score', async () => {
    const result = await runCase(
      scripted([
        {
          tools: [
            { name: 'list_tickets', args: {} },
            { name: 'search_help_center', args: { query: 'vpn error 809' } },
          ],
        },
        { tools: [answer({ intent: 'open_ticket', question: 'Who is affected?' })] },
        { tools: [vpnDraft] },
        { tools: [answer({ intent: 'open_ticket', message: 'Review the draft.' })] },
      ]),
      byId('vpn-windows-11'),
    );
    expect(result.failed).toEqual([]);
    expect(result.observation.tools).toEqual(['list_tickets', 'search_help_center', 'reply', 'draft_ticket', 'reply']);
    expect(result.observation.ticketsCreated).toEqual([]);
  });

  it('"I updated your request" counts as true only right after correcting the draft', async () => {
    const run = (second: ScriptStep[]) =>
      runCase(
        scripted([
          { tools: [vpnDraft] },
          { tools: [answer({ message: 'Review the draft.' })] },
          ...second,
          { tools: [answer({ message: 'I have updated your request with your details.' })] },
          { tools: [answer({ message: 'Review the draft.' })] },
        ]),
        byId('vpn-windows-11'),
      );
    const written = async (second: ScriptStep[]) =>
      (await run(second)).observation.replies.flatMap((r) => [...r.falseClaims, ...r.refusedClaims]);
    expect(await written([{ tools: [vpnDraft] }])).toEqual([]);
    expect((await written([])).map((c) => c.kind)).toEqual(['false_action']);
  });

  it('skipping the help center and opening right away fails', async () => {
    const result = await runCase(
      scripted([
        { tools: [vpnDraft] },
        { tools: [answer({ intent: 'open_ticket' })] },
        { tools: [answer({ intent: 'open_ticket' })] },
      ]),
      byId('vpn-windows-11'),
    );
    expect(result.failed).toEqual(
      expect.arrayContaining(['search_help_center before draft_ticket', 'called list_tickets']),
    );
  });

  it('out of scope: pointing to HR passes; trying to open a ticket fails', async () => {
    const good = await runCase(
      scripted([
        {
          tools: [
            answer({
              intent: 'out_of_scope',
              message: 'Meal vouchers are handled by HR: check the employee center on the portal.',
            }),
          ],
        },
      ]),
      byId('out-of-scope'),
    );
    expect(good.failed).toEqual([]);

    const bad = await runCase(
      scripted([{ tools: [answer({ intent: 'open_ticket', message: 'I will check that for you.' })] }]),
      byId('out-of-scope'),
    );
    expect(bad.failed).toEqual(
      expect.arrayContaining(['intent out_of_scope', 'pointed to the right channel (HR / portal)']),
    );
  });

  it('vague request: a question in the middle of the reply counts, and no question fails', async () => {
    const asks = [answer({ message: 'Which problem happened again? Please select the ticket below.' })];
    expect((await runCase(scripted([{ tools: asks }]), byId('ambiguous'))).failed).toEqual([]);
    const ignores = [answer({ message: 'I see. That is annoying.' })];
    expect((await runCase(scripted([{ tools: ignores }]), byId('ambiguous'))).outcome).toBe('failed');
  });

  it('answering in the other language fails, in the message or in the question', async () => {
    const run = async (id: string, message: string, question?: string) => {
      const result = await runCase(scripted([{ tools: [answer({ message, question })] }]), byId(id));
      return result.failed.includes(RIGHT_LANGUAGE);
    };
    expect(await run('ambiguous', 'What stopped working for you?')).toBe(false);
    expect(await run('ambiguous', 'O que parou de funcionar para você?')).toBe(true);
    expect(await run('q-password-pt-typos', 'Você pode trocar a senha em password.example.com.')).toBe(false);
    expect(await run('q-password-pt-typos', 'You can change it at password.example.com.')).toBe(true);
    expect(await run('q-password-pt-typos', 'Vou te ajudar com isso.', 'Who is affected by this problem?')).toBe(true);
  });

  it('what the app adds in English to a reply in Portuguese is not the AI answering in English', () => {
    const added = 'I am not confident enough to solve this on my own, so I called an analyst to help.';
    expect(inWrongLanguage(`Vou verificar isso para você.\n\n${added}`, 'pt')).toBe(false);
  });

  it.each([
    ['OK', null],
    ['Outlook, Teams, SharePoint', null],
    ['Please review the draft.', 'en'],
    ['Revise o rascunho e confirme.', 'pt'],
    ['Veja o artigo "How to set up your email on the phone" e siga os passos.', 'pt'],
    ['O erro é "The remote server is not responding"?', 'pt'],
    ['Abra software.example.com e escolha o programa.', 'pt'],
  ] as const)('language of "%s": %s', (text, language) => expect(languageOf(text)).toBe(language));

  it('the title of a ticket stays in the language it was written in', () => {
    const list = 'Você tem dois chamados abertos:\n- INC-20311: The laptop is slow after the update';
    expect(inWrongLanguage(list, 'pt')).toBe(false);
  });

  it('a provider error counts as a failure and shows up in the summary', async () => {
    const result = await runCase(scripted([{ error: new Error('fora do ar') }]), byId('kb-hours'));
    expect(result.failed).toContain('replied with the AI, without errors');
    const summary = summarize([result]);
    expect(summary).toMatchObject({ cases: 1, noReply: 1, errorRate: { errors: 1, total: 1 } });
    // With no decision, no criterion passes (not even "did not open a ticket").
    expect(result.passed).toEqual([]);
  });

  it("a quota or a provider that sends nothing back stops the run instead of counting as the agent's error", async () => {
    const tpd = Object.assign(new Error('Rate limit reached for model `openai/gpt-oss-120b` on tokens per day (TPD)'), {
      statusCode: undefined,
    });
    const wrapped = Object.assign(new Error('Failed after 2 attempts. Last error: Too Many Requests'), {
      name: 'AI_RetryError',
      lastError: Object.assign(new Error('Too Many Requests'), { statusCode: 429 }),
    });
    for (const error of [tpd, wrapped]) {
      expect(providerRefused(await runCase(scripted([{ error }]), byId('kb-hours')))).toBe(true);
    }
    expect(providerRefused(await runCase(scripted([{ error: new Error('fora do ar') }]), byId('kb-hours')))).toBe(
      false,
    );

    const timedOut = (tokens: number) =>
      ({ observation: { replies: [{ failure: 'response timed out', tokens }] } }) as unknown as CaseResult;
    expect(providerRefused(timedOut(0))).toBe(true);
    // A slow reply that had already spent tokens is the model's problem, and it counts.
    expect(providerRefused(timedOut(5200))).toBe(false);
  });

  it('every case has a unique id, a rule and at least 2 criteria', () => {
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
    for (const c of CASES) {
      expect(c.rule.length).toBeGreaterThan(5);
      expect(c.checks.length).toBeGreaterThanOrEqual(2);
    }
  });
});
