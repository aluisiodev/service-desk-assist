import { timingSafeEqual } from 'node:crypto';
import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../context';
import { forbidden, unauthorized } from '../errors';

export const API_KEY_HEADER = 'x-api-key';
export const ACTOR_HEADER = 'x-actor-id';
export const VIA_HEADER = 'x-actor-via';

function sameSecret(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** Only the app/agent (whoever has the key) talks to the service desk. */
export function requireApiKey(apiKey: string) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const provided = c.req.header(API_KEY_HEADER);
    if (!provided || !sameSecret(provided, apiKey)) throw unauthorized('Missing or invalid API key.');
    await next();
  });
}

/**
 * Identifies the employee on whose behalf the call is made. The app fills in this header
 * from the authenticated session; the LLM never picks the value.
 */
export const requireActor = createMiddleware<AppEnv>(async (c, next) => {
  const actorId = c.req.header(ACTOR_HEADER);
  if (!actorId) throw unauthorized(`Header ${ACTOR_HEADER} is required.`);
  const employee = await c.var.repos.employees.findById(actorId);
  if (!employee) throw unauthorized('Unknown employee.');
  c.set('actor', { employee, viaAgent: c.req.header(VIA_HEADER) === 'agent' });
  await next();
});

export const requireAnalyst = createMiddleware<AppEnv>(async (c, next) => {
  if (c.var.actor.employee.role !== 'analyst') throw forbidden('Only analysts can do this.');
  await next();
});
