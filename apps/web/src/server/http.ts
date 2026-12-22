import 'server-only';
import { apiError, describeError } from './api-error';
import type { SessionUser } from './auth/sessions';
import { currentUser } from './auth/session';
import { isSameOrigin } from './origin';

export { apiError, describeError, readJson } from './api-error';

type Handler<C> = (user: SessionUser, req: Request, ctx: C) => Promise<Response>;

/** Envolve uma rota de API: autenticação, papel, origem e tradução de erros. */
export function withUser<C = unknown>(role: 'employee' | 'analyst', handler: Handler<C>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    if (req.method !== 'GET' && !isSameOrigin(req)) return apiError(403, 'forbidden', 'Origem não permitida.');
    const user = await currentUser();
    if (!user) return apiError(401, 'unauthorized', 'Sua sessão expirou. Entre de novo.');
    if (user.role !== role) return apiError(403, 'forbidden', 'Acesso não permitido para o seu perfil.');
    try {
      return await handler(user, req, ctx);
    } catch (err) {
      const e = describeError(err);
      return apiError(e.status, e.code, e.message);
    }
  };
}
