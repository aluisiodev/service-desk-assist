import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

export const CLIENT = { id: 'test-client', secret: 'test-secret' };

export interface FakeProvider {
  readonly issuer: string;
  /** What the ID token says. Change it to simulate accounts, and `null` removes a claim. */
  claims: Record<string, unknown>;
  /** What the second address (userinfo) says. */
  userInfo: Record<string, unknown>;
  /** Signs with a key that the provider does not publish. */
  forgeSignature: boolean;
  /** Approves the request, as if the person had chosen the account, and gives the query of the callback. */
  approve(authorizationUrl: URL): string;
  close(): Promise<void>;
}

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

async function form(req: IncomingMessage): Promise<URLSearchParams> {
  let body = '';
  for await (const chunk of req) body += String(chunk);
  return new URLSearchParams(body);
}

/**
 * An OpenID Connect provider for the tests, over real HTTP: it checks the client, the redirect address and
 * PKCE, each code works once, and the ID token is signed. In the browser, it shows a page asking for an email.
 */
export async function startFakeProvider(port = 0): Promise<FakeProvider> {
  const real = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const codes = new Map<string, URLSearchParams>();
  let issuer = '';

  const jwt = (claims: object, key: KeyObject) => {
    const content = `${b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' })}.${b64(claims)}`;
    return `${content}.${sign('sha256', Buffer.from(content), key).toString('base64url')}`;
  };

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', issuer);
      const json = (body: object, status = 200) => {
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      };
      switch (url.pathname) {
        case '/.well-known/openid-configuration':
          return json({
            issuer,
            authorization_endpoint: `${issuer}/authorize`,
            token_endpoint: `${issuer}/token`,
            jwks_uri: `${issuer}/jwks`,
            userinfo_endpoint: `${issuer}/userinfo`,
            response_types_supported: ['code'],
            subject_types_supported: ['public'],
            id_token_signing_alg_values_supported: ['RS256'],
            code_challenge_methods_supported: ['S256'],
          });
        case '/jwks':
          return json({ keys: [{ ...real.publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' }] });
        case '/authorize': {
          const email = url.searchParams.get('as');
          if (email) {
            provider.claims = { email, email_verified: true };
            const back = `${url.searchParams.get('redirect_uri')}${provider.approve(url)}`;
            return void res.writeHead(302, { location: back }).end();
          }
          const hidden = [...url.searchParams].map(([k, v]) => `<input type="hidden" name="${k}" value="${v}">`);
          return void res
            .writeHead(200, { 'content-type': 'text/html' })
            .end(`<form>${hidden.join('')}<label>Account <input name="as"></label><button>Choose</button></form>`);
        }
        case '/token': {
          const body = await form(req);
          if (body.get('client_id') !== CLIENT.id || body.get('client_secret') !== CLIENT.secret) {
            return json({ error: 'invalid_client' }, 401);
          }
          const asked = codes.get(body.get('code') ?? '');
          codes.delete(body.get('code') ?? '');
          const challenge = createHash('sha256')
            .update(body.get('code_verifier') ?? '')
            .digest('base64url');
          if (
            !asked ||
            asked.get('redirect_uri') !== body.get('redirect_uri') ||
            asked.get('code_challenge') !== challenge
          ) {
            return json({ error: 'invalid_grant' }, 400);
          }
          const now = Math.floor(Date.now() / 1000);
          const claims = {
            iss: issuer,
            aud: CLIENT.id,
            sub: 'account-1',
            iat: now,
            exp: now + 300,
            nonce: asked.get('nonce'),
            ...provider.claims,
          };
          const key = provider.forgeSignature ? other.privateKey : real.privateKey;
          return json({ access_token: 'access', token_type: 'Bearer', id_token: jwt(claims, key) });
        }
        case '/userinfo':
          return json({ sub: 'account-1', ...provider.userInfo });
        default:
          return json({ error: 'not_found' }, 404);
      }
    })();
  });
  await new Promise<void>((resolve) => server.listen(port, 'localhost', resolve));
  issuer = `http://localhost:${(server.address() as AddressInfo).port}`;

  const provider: FakeProvider = {
    issuer,
    claims: {},
    userInfo: {},
    forgeSignature: false,
    approve(authorizationUrl) {
      const code = randomUUID();
      codes.set(code, authorizationUrl.searchParams);
      return `?${new URLSearchParams({ code, state: authorizationUrl.searchParams.get('state') ?? '' })}`;
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
  return provider;
}
