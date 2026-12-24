import { isServiceAccount, type Employee } from '@sda/domain';
import * as oidc from 'openid-client';
import { z } from 'zod';

export const GOOGLE_ISSUER = 'https://accounts.google.com';

export interface OidcSettings {
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
  /** Address people use to open the app, without a path. */
  readonly origin: string;
  /** Accept the email of a provider that does not say whether it was verified. */
  readonly trustEmail: boolean;
}

/** Why someone could not sign in. The sign-in page has a text for each one. */
export const SIGN_IN_PROBLEMS = [
  'cancelled',
  'expired',
  'failed',
  'unverified_email',
  'not_registered',
  'directory_unavailable',
] as const;
export type SignInProblem = (typeof SIGN_IN_PROBLEMS)[number];

export class SignInError extends Error {
  constructor(
    readonly problem: SignInProblem,
    options?: ErrorOptions,
  ) {
    super(`Sign-in refused: ${problem}`, options);
  }
}

/** What must survive the trip to the provider and back. It stays in a short-lived httpOnly cookie. */
const FlowSchema = z.object({ state: z.string().min(1), nonce: z.string().min(1), verifier: z.string().min(1) });
type Flow = z.infer<typeof FlowSchema>;

const encodeFlow = (flow: Flow): string => Buffer.from(JSON.stringify(flow)).toString('base64url');
function decodeFlow(value: string | undefined): Flow | null {
  if (!value) return null;
  try {
    return FlowSchema.parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')));
  } catch {
    return null;
  }
}

export const redirectUri = (origin: string): string => `${origin}/api/auth/callback`;

const isLocal = (url: URL): boolean => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
/** By host: the address may have capital letters or end with a slash. */
const isGoogle = (issuer: string): boolean => new URL(issuer).host === new URL(GOOGLE_ISSUER).host;

/** What the provider says about the person. */
type Claims = Readonly<Record<string, unknown>>;

/**
 * The email, only if the provider vouches that it belongs to this person: it decides whose tickets they see.
 *
 * Google also creates accounts with an address from another company, and does not check again whether the
 * person still has it. It only vouches for Gmail and for Google Workspace (`hd`).
 */
export function trustedEmail(claims: Claims, settings: Pick<OidcSettings, 'issuer' | 'trustEmail'>): string | null {
  const { email, email_verified: verified } = claims;
  if (typeof email !== 'string' || !email) return null;
  const normalized = email.trim().toLowerCase();
  if (isGoogle(settings.issuer)) {
    const vouched = normalized.endsWith('@gmail.com') || (typeof claims.hd === 'string' && claims.hd !== '');
    return verified === true && vouched ? normalized : null;
  }
  // Some providers send the claim as text.
  if (verified === true || verified === 'true') return normalized;
  return verified === undefined && settings.trustEmail ? normalized : null;
}

/** Sign-in with OpenID Connect: authorization code flow with PKCE, state and nonce. */
export class OidcSignIn {
  private provider: Promise<oidc.Configuration> | undefined;

  constructor(
    private readonly settings: OidcSettings,
    /** Who can enter, and with which role, is decided by the directory of the ticket system. */
    private readonly findEmployeeByEmail: (email: string) => Promise<Employee | null>,
  ) {}

  /** Read once from the provider. After a failure, the next sign-in tries again. */
  private configuration(): Promise<oidc.Configuration> {
    const { issuer, clientId, clientSecret } = this.settings;
    const server = new URL(issuer);
    this.provider ??= oidc
      .discovery(server, clientId, clientSecret, undefined, {
        timeout: 10,
        execute: [oidc.enableNonRepudiationChecks, ...(isLocal(server) ? [oidc.allowInsecureRequests] : [])],
      })
      .catch((err: unknown) => {
        this.provider = undefined;
        throw err;
      });
    return this.provider;
  }

  /** Where to send the browser, and what to keep in the cookie until it comes back. */
  async begin(): Promise<{ url: URL; flow: string }> {
    try {
      const provider = await this.configuration();
      const flow: Flow = {
        state: oidc.randomState(),
        nonce: oidc.randomNonce(),
        verifier: oidc.randomPKCECodeVerifier(),
      };
      const url = oidc.buildAuthorizationUrl(provider, {
        redirect_uri: redirectUri(this.settings.origin),
        scope: 'openid email profile',
        state: flow.state,
        nonce: flow.nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(flow.verifier),
        code_challenge_method: 'S256',
        // On a shared computer, the next person must be able to choose their own account.
        prompt: 'select_account',
      });
      return { url, flow: encodeFlow(flow) };
    } catch (err) {
      throw new SignInError('failed', { cause: err });
    }
  }

  /** Checks the answer of the provider and finds the person. `search` is the query of the callback address. */
  async finish(search: string, flowCookie: string | undefined): Promise<Employee> {
    const flow = decodeFlow(flowCookie);
    if (!flow) throw new SignInError('expired');
    const email = trustedEmail(await this.claims(search, flow), this.settings);
    if (!email) throw new SignInError('unverified_email');

    let employee: Employee | null;
    try {
      employee = await this.findEmployeeByEmail(email);
    } catch (err) {
      throw new SignInError('directory_unavailable', { cause: err });
    }
    // The integration service account is not a person.
    if (!employee || isServiceAccount(employee)) throw new SignInError('not_registered');
    return employee;
  }

  private async claims(search: string, flow: Flow): Promise<Claims> {
    try {
      const provider = await this.configuration();
      const tokens = await oidc.authorizationCodeGrant(provider, new URL(redirectUri(this.settings.origin) + search), {
        expectedState: flow.state,
        expectedNonce: flow.nonce,
        pkceCodeVerifier: flow.verifier,
        idTokenExpected: true,
      });
      const claims = tokens.claims();
      if (!claims) throw new Error('The provider did not send an ID token.');
      if (claims.email !== undefined || !provider.serverMetadata().userinfo_endpoint) return claims;
      // Some providers only give the email at this second address.
      return await oidc.fetchUserInfo(provider, tokens.access_token, claims.sub);
    } catch (err) {
      const cancelled = err instanceof oidc.AuthorizationResponseError && err.error === 'access_denied';
      throw new SignInError(cancelled ? 'cancelled' : 'failed', { cause: err });
    }
  }
}
