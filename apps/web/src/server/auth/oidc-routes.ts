import 'server-only';
import { cookies } from 'next/headers';
import { apiError } from '../api-error';
import { container } from '../container';
import { logger } from '../log';
import { appOrigin } from '../origin';
import { SignInError } from './oidc';
import { homeFor } from './session';
import { startSession } from './session-cookie';

const log = logger('sign-in');

const FLOW_COOKIE = 'sda_sign_in';
const FLOW_PATH = '/api/auth';
const FLOW_SECONDS = 10 * 60;

/** Next sees itself as localhost behind a proxy, so the address always comes from the settings. */
const goTo = (url: string | URL): Response =>
  new Response(null, {
    status: 303,
    headers: { location: new URL(url, appOrigin(process.env)).href, 'cache-control': 'no-store' },
  });

function refused(err: unknown): Response {
  if (!(err instanceof SignInError)) throw err;
  const cause = err.cause instanceof Error ? err.cause.message : undefined;
  log.warn(err.message, { cause });
  return goTo(`/login?problem=${err.problem}`);
}

const notFound = () => apiError(404, 'not_found', 'Not found.');
const secure = () => appOrigin(process.env).startsWith('https://');

/** GET /api/auth/login: sends the browser to the provider. */
export async function beginSignIn(): Promise<Response> {
  const { oidc } = await container();
  if (!oidc) return notFound();
  try {
    const { url, flow } = await oidc.begin();
    (await cookies()).set(FLOW_COOKIE, flow, {
      httpOnly: true,
      // Lax: the browser sends it when the provider brings the person back.
      sameSite: 'lax',
      secure: secure(),
      path: FLOW_PATH,
      maxAge: FLOW_SECONDS,
    });
    return goTo(url);
  } catch (err) {
    return refused(err);
  }
}

/** GET /api/auth/callback: the provider brings the person back here. */
export async function finishSignIn(req: Request): Promise<Response> {
  const { oidc } = await container();
  if (!oidc) return notFound();
  const store = await cookies();
  const flow = store.get(FLOW_COOKIE)?.value;
  // Each attempt is used once, whatever the result.
  store.delete({ name: FLOW_COOKIE, path: FLOW_PATH });
  try {
    const employee = await oidc.finish(new URL(req.url).search, flow);
    await startSession(employee, { remember: false, secure: secure() });
    return goTo(homeFor(employee));
  } catch (err) {
    return refused(err);
  }
}
