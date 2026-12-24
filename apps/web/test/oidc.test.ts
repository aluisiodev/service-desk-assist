import type { Employee } from '@sda/domain';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessCheck } from '@/server/auth/access-check';
import { GOOGLE_ISSUER, OidcSignIn, trustedEmail, type OidcSettings } from '@/server/auth/oidc';
import { SessionRepository } from '@/server/auth/sessions';
import { EnvSchema, oidcSettingsFrom, providerName } from '@/server/env';
import { appOrigin } from '@/server/origin';
import { CLIENT, startFakeProvider, type FakeProvider } from './fake-oidc';
import { ANA, createConversationRepo, createServiceDesk, databaseOf, NOW, RAFAEL } from './helpers';

vi.mock('server-only', () => ({}));

let provider: FakeProvider;
let lookup: (email: string) => Promise<Employee | null>;
beforeAll(async () => {
  provider = await startFakeProvider();
  const { client } = await createServiceDesk();
  lookup = (email) => client.findEmployeeByEmail(email);
});
afterAll(() => provider.close());
beforeEach(() => {
  provider.claims = { email: 'ana.souza@example.com', email_verified: true };
  provider.userInfo = {};
  provider.forgeSignature = false;
});

const signIn = (changes: Partial<OidcSettings> = {}, find = lookup) =>
  new OidcSignIn(
    {
      issuer: provider.issuer,
      clientId: CLIENT.id,
      clientSecret: CLIENT.secret,
      origin: 'http://localhost:3000',
      trustEmail: false,
      ...changes,
    },
    find,
  );

async function complete(oidc = signIn()) {
  const { url, flow } = await oidc.begin();
  return oidc.finish(provider.approve(url), flow);
}
const refusedAs = (problem: string) => expect.objectContaining({ problem });

describe('real sign-in', () => {
  it('asks the provider with PKCE, state and nonce, and only shows the client id', async () => {
    const { url } = await signIn().begin();
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT.id,
      redirect_uri: 'http://localhost:3000/api/auth/callback',
      response_type: 'code',
      scope: 'openid email profile',
      code_challenge_method: 'S256',
      prompt: 'select_account',
      state: expect.stringMatching(/.{20,}/),
      nonce: expect.stringMatching(/.{20,}/),
    });
    expect(url.href).not.toContain(CLIENT.secret);
  });

  it('the role comes from the directory, whatever the provider says', async () => {
    provider.claims = { email: 'Ana.Souza@Example.com', email_verified: true, role: 'analyst' };
    expect(await complete()).toMatchObject({ id: 'emp-ana', role: 'employee' });
    provider.claims = { email: 'rafael.lima@example.com', email_verified: true };
    expect(await complete()).toMatchObject({ id: 'ana-rafael', role: 'analyst', supportGroup: 'N2' });
  });

  it('refuses who is not in the directory, and the integration service account', async () => {
    for (const email of ['nobody@example.com', 'workspace.integration@example.com']) {
      provider.claims = { email, email_verified: true };
      await expect(complete()).rejects.toEqual(refusedAs('not_registered'));
    }
  });

  it('refuses an email that was not verified', async () => {
    provider.claims = { email: 'ana.souza@example.com', email_verified: false };
    await expect(complete()).rejects.toEqual(refusedAs('unverified_email'));
    await expect(complete(signIn({ trustEmail: true }))).rejects.toEqual(refusedAs('unverified_email'));
    provider.claims = { email: 'ana.souza@example.com' };
    await expect(complete()).rejects.toEqual(refusedAs('unverified_email'));
    expect(await complete(signIn({ trustEmail: true }))).toMatchObject({ id: 'emp-ana' });
  });

  it('asks the second address when the token has no email', async () => {
    provider.claims = {};
    provider.userInfo = { email: 'ana.souza@example.com', email_verified: true };
    expect(await complete()).toMatchObject({ id: 'emp-ana' });
    provider.userInfo = { ...provider.userInfo, sub: 'someone-else' };
    await expect(complete()).rejects.toEqual(refusedAs('failed'));
  });

  it.each([
    ['another app', { aud: 'another-client' }],
    ['another provider', { iss: 'https://evil.example' }],
    ['another attempt', { nonce: 'other' }],
    ['the past', { iat: 1, exp: 2 }],
  ])('refuses a token of %s', async (_, claims) => {
    provider.claims = { ...provider.claims, ...claims };
    await expect(complete()).rejects.toEqual(refusedAs('failed'));
  });

  it('refuses a token that the provider did not sign', async () => {
    provider.forgeSignature = true;
    await expect(complete()).rejects.toEqual(refusedAs('failed'));
  });

  it('refuses an answer that belongs to another browser, or used twice', async () => {
    const oidc = signIn();
    const mine = await oidc.begin();
    const attacker = await oidc.begin();
    const answer = provider.approve(attacker.url);
    await expect(oidc.finish(answer, mine.flow)).rejects.toEqual(refusedAs('failed'));
    for (const cookie of [undefined, '', 'garbage', Buffer.from('{}').toString('base64url')]) {
      await expect(oidc.finish(answer, cookie)).rejects.toEqual(refusedAs('expired'));
    }
    // The state is not enough: the code also needs the secret of the browser that asked for it.
    const state = mine.url.searchParams.get('state')!;
    const stolen = answer.replace(/state=.*/, `state=${state}`);
    await expect(oidc.finish(stolen, mine.flow)).rejects.toEqual(refusedAs('failed'));

    const again = await oidc.begin();
    const once = provider.approve(again.url);
    await oidc.finish(once, again.flow);
    await expect(oidc.finish(once, again.flow)).rejects.toEqual(refusedAs('failed'));
  });

  it('tells a canceled sign-in from a failure', async () => {
    const oidc = signIn();
    const { url, flow } = await oidc.begin();
    const state = url.searchParams.get('state');
    await expect(oidc.finish(`?error=access_denied&state=${state}`, flow)).rejects.toEqual(refusedAs('cancelled'));
    await expect(oidc.finish(`?error=server_error&state=${state}`, flow)).rejects.toEqual(refusedAs('failed'));
    await expect(complete(signIn({ clientSecret: 'wrong' }))).rejects.toEqual(refusedAs('failed'));
  });

  it('with the directory down, says so and nobody enters', async () => {
    const down = signIn({}, () => Promise.reject(new Error('down')));
    await expect(complete(down)).rejects.toEqual(refusedAs('directory_unavailable'));
  });

  it('recovers when the provider was down on the first attempt', async () => {
    const late = await startFakeProvider();
    const port = Number(new URL(late.issuer).port);
    await late.close();
    const oidc = signIn({ issuer: late.issuer });
    await expect(oidc.begin()).rejects.toEqual(refusedAs('failed'));
    const back = await startFakeProvider(port);
    await expect(oidc.begin()).resolves.toBeDefined();
    await back.close();
  });
});

describe('email of a Google account', () => {
  const google = { issuer: GOOGLE_ISSUER, trustEmail: true };

  it('is only trusted when Google vouches for it', () => {
    const ofCompany = { email: 'Ana@acme.example', email_verified: true };
    expect(trustedEmail({ ...ofCompany, hd: 'acme.example' }, google)).toBe('ana@acme.example');
    expect(trustedEmail({ email: 'ana@gmail.com', email_verified: true }, google)).toBe('ana@gmail.com');
    // A personal Google account created with a company address: the person may have left that company.
    expect(trustedEmail(ofCompany, google)).toBeNull();
    expect(trustedEmail(ofCompany, { ...google, issuer: 'https://Accounts.Google.com/' })).toBeNull();
    expect(trustedEmail({ ...ofCompany, hd: 'acme.example', email_verified: false }, google)).toBeNull();
    expect(trustedEmail({ email: 'ana@gmail.com' }, google)).toBeNull();
  });
});

describe('access of who is signed in', () => {
  const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);
  const { employeeId, ...person } = RAFAEL;
  const rafael: Employee = { id: employeeId, ...person };

  it('follows the directory: role changed, person removed, directory down', async () => {
    let answer: () => Promise<Employee | null> = async () => rafael;
    const find = vi.fn(() => answer());
    const check = new AccessCheck(find);
    expect(await check.current(RAFAEL, minutes(0))).toEqual(RAFAEL);
    answer = async () => ({ ...rafael, role: 'employee', supportGroup: null });
    expect((await check.current(RAFAEL, minutes(4)))?.role).toBe('analyst');
    expect(find).toHaveBeenCalledTimes(1);
    expect((await check.current(RAFAEL, minutes(6)))?.role).toBe('employee');

    // The session still says "analyst", but what counts is the last answer of the directory.
    answer = () => Promise.reject(new Error('down'));
    expect((await check.current(RAFAEL, minutes(12)))?.role).toBe('employee');

    answer = async () => null;
    expect(await check.current(RAFAEL, minutes(13))).toBeNull();
    answer = async () => ({ ...rafael, id: 'someone-new' });
    expect(await check.current(RAFAEL, minutes(13))).toBeNull();
  });

  it('a session of the demo sign-in is worth nothing after turning on the real one', async () => {
    const db = databaseOf(await createConversationRepo());
    const demo = new SessionRepository(db);
    const real = new SessionRepository(db, 'oidc:');
    const ana: Employee = { ...ANA, id: ANA.employeeId };
    const fromDemo = await demo.create(ana, { remember: true, now: NOW });
    const fromReal = await real.create(ana, { remember: false, now: NOW });
    expect(await real.find(fromDemo.token, NOW)).toBeNull();
    expect(await demo.find(fromReal.token, NOW)).toBeNull();
    expect(await real.find(fromReal.token, NOW)).toEqual(ANA);
  });
});

describe('sign-in settings', () => {
  const oidc = { SIGN_IN: 'oidc', OIDC_CLIENT_ID: 'id', OIDC_CLIENT_SECRET: 'secret' };
  const problems = (env: object) => EnvSchema.safeParse(env).error?.issues.map((i) => i.path[0]);

  it('stays in the demo until someone turns it on; Google is the default provider', () => {
    expect(oidcSettingsFrom(EnvSchema.parse({ ...oidc, SIGN_IN: '' }), {})).toBeUndefined();
    const e = EnvSchema.parse(oidc);
    expect(oidcSettingsFrom(e, { RENDER_EXTERNAL_URL: 'https://app.onrender.com' })).toMatchObject({
      issuer: GOOGLE_ISSUER,
      origin: 'https://app.onrender.com',
      trustEmail: false,
    });
    expect(providerName(e)).toBe('Google');
    expect(providerName(EnvSchema.parse({ ...oidc, OIDC_ISSUER: 'https://id.acme.example' }))).toBe(
      'your company account',
    );
  });

  it('a real ticket system starts in production with the real sign-in', () => {
    const real = { NODE_ENV: 'production', TICKET_SYSTEM: 'http', TICKET_API_URL: 'https://t.example.com' };
    expect(problems(real)).toEqual(['ALLOW_DEMO_SIGN_IN']);
    expect(problems({ ...real, ...oidc })).toBeUndefined();
  });

  it('refuses what would be unsafe or incomplete', () => {
    expect(problems({ SIGN_IN: 'oidc' })).toEqual(['OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET']);
    for (const tenant of ['common', 'organizations', 'consumers']) {
      const issuer = `https://login.microsoftonline.com/${tenant}/v2.0`;
      expect(problems({ ...oidc, OIDC_ISSUER: issuer })).toEqual(['OIDC_ISSUER']);
    }
    for (const url of ['http://id.acme.example', 'http://localhost.evil.example']) {
      expect(problems({ ...oidc, OIDC_ISSUER: url })).toEqual(['OIDC_ISSUER']);
      expect(problems({ ...oidc, APP_ORIGIN: url })).toEqual(['APP_ORIGIN']);
    }
    expect(problems({ ...oidc, APP_ORIGIN: 'app.acme.example' })).toEqual(['APP_ORIGIN']);
  });

  it('the address of the app never comes from the request', () => {
    expect(appOrigin({})).toBe('http://localhost:3000');
    expect(appOrigin({ PORT: '4000' })).toBe('http://localhost:4000');
    expect(appOrigin({ APP_ORIGIN: 'https://it.acme.example/', RENDER_EXTERNAL_URL: 'https://x.onrender.com' })).toBe(
      'https://it.acme.example',
    );
  });
});
