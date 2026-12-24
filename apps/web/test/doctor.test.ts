import { createGlpi, createHttpApi } from '@sda/ticket-desk';
import { describe, expect, it } from 'vitest';
import { createFakeTicketApi } from '../../../packages/ticket-desk/test/fake-ticket-api';
import { createFakeGlpi } from '../../../packages/ticket-desk/test/fake-glpi';
import { CLIENT, startFakeProvider } from './fake-oidc';
import { llmSettingsFrom } from '@/server/agent/llm/providers';
import { checkAi, checkSignIn, checkTickets } from '@/server/doctor/checks';

const settings = llmSettingsFrom({
  LLM_CUSTOM_BASE_URL: 'http://localhost:11434/v1',
  LLM_CUSTOM_MODEL: 'my-model',
  LLM_CUSTOM_API_KEY: 'secret-key',
});
const ai = (reply: () => Response | Promise<Response>) =>
  checkAi('custom', settings, { google: undefined, groq: undefined }, async () => reply());

describe('doctor: AI', () => {
  it('passes when the model calls the tool', async () => {
    const reply = { choices: [{ message: { tool_calls: [{ id: '1' }] } }] };
    expect(await ai(() => Response.json(reply))).toMatchObject({ status: 'ok' });
  });

  it.each([
    [401, {}, 'LLM_CUSTOM_API_KEY'],
    [404, {}, 'LLM_CUSTOM_MODEL and LLM_CUSTOM_BASE_URL'],
    [429, {}, 'plan of this key'],
    [400, { error: { message: 'tool_choice not supported' } }, 'LLM_CUSTOM_TOOL_CHOICE=auto'],
    [200, { choices: [{ message: { content: 'pong' } }] }, 'model with tool calling'],
    [200, { hello: 'world' }, 'LLM_CUSTOM_BASE_URL'],
  ])('HTTP %i %j says to look at: %s', async (status, body, fix) => {
    const finding = await ai(() => Response.json(body, { status }));
    expect(finding).toMatchObject({ status: 'problem', fix: expect.stringContaining(fix) });
    expect(JSON.stringify(finding)).not.toContain('secret-key');
  });

  it('Google refuses a wrong key with HTTP 400 and a list', async () => {
    const reply = [{ error: { code: 400, message: 'Please pass a valid API key', status: 'INVALID_ARGUMENT' } }];
    const google = llmSettingsFrom({ GOOGLE_GENERATIVE_AI_API_KEY: 'wrong' });
    const finding = await checkAi('google', google, { google: 'wrong', groq: undefined }, async () =>
      Response.json(reply, { status: 400 }),
    );
    expect(finding).toMatchObject({ status: 'problem', fix: 'Check GOOGLE_GENERATIVE_AI_API_KEY.' });
  });

  it('server off: mentions Docker, where localhost is another machine', async () => {
    const finding = await ai(() => Promise.reject(new TypeError('fetch failed')));
    expect(finding.fix).toContain('host.docker.internal');
  });

  it('without a key it is only a warning', async () => {
    expect(await checkAi('groq', settings, { google: undefined, groq: undefined })).toMatchObject({
      status: 'warning',
    });
  });
});

describe('doctor: sign-in', () => {
  it('finds the provider and checks the client, without showing the secret', async () => {
    const provider = await startFakeProvider();
    const settings = {
      issuer: provider.issuer,
      clientId: CLIENT.id,
      clientSecret: CLIENT.secret,
      origin: 'https://it.acme.example',
      trustEmail: false,
    };
    const good = await checkSignIn(settings);
    expect(good).toMatchObject([{ status: 'ok' }]);
    expect(good[0]?.text).toContain('https://it.acme.example/api/auth/callback');
    const wrong = await checkSignIn({ ...settings, clientSecret: 'wrong-secret' });
    expect(wrong).toMatchObject([{ status: 'problem', fix: expect.stringContaining('OIDC_CLIENT_SECRET') }]);
    expect(JSON.stringify([good, wrong])).not.toMatch(/wrong-secret|test-secret/);
    await provider.close();
    expect(await checkSignIn(settings)).toMatchObject([{ status: 'problem', fix: 'Check OIDC_ISSUER.' }]);
  });
});

describe('doctor: ticket system', () => {
  async function setup(changes: object = {}) {
    const api = createFakeTicketApi();
    const call = { actorId: '7', viaAgent: true };
    const ticket = { title: 'Printer', description: 'It does not print.', priority: 'high', requesterId: '7' };
    await createHttpApi(api.options).connector.createTicket(call, ticket as never, 'k');
    return { api, system: createHttpApi({ ...api.options, ...changes }) };
  }

  it('checks the list, the directory and one person, without writing anything', async () => {
    const { api, system } = await setup();
    const before = api.requests.length;
    const findings = await checkTickets(system, 'maria@acme.example');
    expect(findings.map((f) => f.status)).toEqual(['ok', 'ok']);
    expect(findings[1]?.text).toContain('Maria Lopes (employee) can sign in and has 1 ticket(s)');
    expect(api.requests.slice(before).every((r) => r.method === 'GET')).toBe(true);
  });

  it('says what to fix', async () => {
    const last = async (s: Parameters<typeof checkTickets>[0], email?: string) => (await checkTickets(s, email)).at(-1);
    expect((await last((await setup({ token: 'wrong' })).system))?.fix).toContain('TICKET_API_TOKEN');
    expect((await last((await setup()).system, 'nobody@acme.example'))?.status).toBe('problem');

    const prefix = await checkTickets((await setup({ numberPrefixes: ['SD-'] })).system);
    expect(prefix.find((f) => f.status === 'problem')?.fix).toContain('TICKET_NUMBER_PREFIXES');

    const { api, system } = await setup();
    api.tickets.get('1000')!['status'] = 'Doing';
    expect(await last(system)).toMatchObject({ status: 'problem', fix: expect.stringContaining('docs/connectors.md') });
  });

  it('GLPI: says what to change there', async () => {
    const check = async (fake: object, more: object = {}) => {
      const glpi = createFakeGlpi(fake);
      return checkTickets({ ...createGlpi({ ...glpi.options, ...more }), helpCenter: undefined }, 'ivo@acme.example');
    };
    expect((await check({})).at(-1)?.text).toContain('Ivo Prado (analyst) can sign in');
    expect((await check({}, { userToken: 'wrong' })).at(-1)?.fix).toContain('GLPI_USER_TOKEN');
    expect((await check({ rights: 1024 })).at(-1)?.text).toContain('"Change the priority"');
    expect((await check({}, { categories: { email: 99 } })).at(-1)?.fix).toContain('GLPI_CATEGORIES');
  });
});
