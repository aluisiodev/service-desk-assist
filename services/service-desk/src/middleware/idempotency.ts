import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../context';
import { AppError } from '../errors';

export const IDEMPOTENCY_HEADER = 'idempotency-key';

/**
 * Requests in progress, by employee + key. The response is only stored at the end; without this wait,
 * two identical requests at the same time would not see each other's response and would create two tickets.
 * It lives in memory: enough for one process. With several instances, the key would be reserved in the database.
 */
const inFlight = new Map<string, Promise<void>>();

/**
 * POST with Idempotency-Key: if the same key (from the same employee) was already processed,
 * return the stored response instead of running it again. This is what lets the client
 * safely repeat a ticket creation after a legacy outage.
 */
export const idempotency = createMiddleware<AppEnv>(async (c, next) => {
  const key = c.req.header(IDEMPOTENCY_HEADER);
  if (c.req.method !== 'POST' || !key) {
    await next();
    return undefined;
  }
  if (key.length > 200) throw new AppError(400, 'invalid_idempotency_key', 'Idempotency-Key is too long.');

  const actorId = c.var.actor.employee.id;
  const repo = c.var.repos.idempotency;

  const slot = `${actorId}\n${key}`;
  while (inFlight.has(slot)) await inFlight.get(slot);
  let release = () => {};
  inFlight.set(slot, new Promise<void>((resolve) => (release = resolve)));

  try {
    const stored = await repo.find(key, actorId);
    if (stored) {
      if (stored.method !== c.req.method || stored.path !== c.req.path) {
        throw new AppError(
          422,
          'idempotency_key_reused',
          'This Idempotency-Key was already used in another operation.',
        );
      }
      return new Response(stored.body, {
        status: stored.status,
        headers: { 'content-type': 'application/json; charset=utf-8', 'idempotent-replay': 'true' },
      });
    }

    await next();

    if (c.res.status >= 200 && c.res.status < 300) {
      const body = await c.res.clone().text();
      await repo.save(
        key,
        actorId,
        { method: c.req.method, path: c.req.path, status: c.res.status, body },
        c.var.clock().toISOString(),
      );
    }
    return undefined;
  } finally {
    inFlight.delete(slot);
    release();
  }
});
