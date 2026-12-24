import 'server-only';
import { apiError, describeError } from './api-error';
import type { SessionUser } from './auth/sessions';
import { currentUser } from './auth/session';
import { withRequestId } from './log';
import { isSameOrigin } from './origin';

export { apiError, describeError, readJson } from './api-error';

type Handler<C> = (user: SessionUser, req: Request, ctx: C) => Promise<Response>;

/** Wraps an API route: authentication, role, origin and error translation. */
export function withUser<C = unknown>(role: 'employee' | 'analyst', handler: Handler<C>) {
  const handle = async (req: Request, ctx: C): Promise<Response> => {
    if (req.method !== 'GET' && !isSameOrigin(req)) return apiError(403, 'forbidden', 'Origin not allowed.');
    const user = await currentUser();
    if (!user) return apiError(401, 'unauthorized', 'Your session has expired. Please sign in again.');
    if (user.role !== role) return apiError(403, 'forbidden', 'Your profile does not have access to this.');
    try {
      return await handler(user, req, ctx);
    } catch (err) {
      const e = describeError(err);
      return apiError(e.status, e.code, e.message);
    }
  };
  return (req: Request, ctx: C): Promise<Response> => withRequestId(() => handle(req, ctx));
}
