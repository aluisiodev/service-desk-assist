import { createMiddleware } from 'hono/factory';
import type { AppEnv, ChaosOptions } from '../context';

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Simulates the unstable legacy system: every now and then it "goes down" for a few seconds and
 * every request gets a 503 until it is back. The failure happens before the handler, so
 * it never leaves a write half done.
 */
export function chaos(options: ChaosOptions) {
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  let outageUntil = 0;

  return createMiddleware<AppEnv>(async (c, next) => {
    if (options.latencyMs > 0) await sleep(Math.round(random() * options.latencyMs));

    const t = now();
    if (t >= outageUntil && options.failureRate > 0 && random() < options.failureRate) {
      outageUntil = t + options.outageMs;
    }
    if (t < outageUntil) {
      const retryAfter = Math.max(1, Math.ceil((outageUntil - t) / 1000));
      c.header('Retry-After', String(retryAfter));
      return c.json(
        { error: { code: 'service_unavailable', message: 'Ticket system unavailable at the moment.' } },
        503,
      );
    }
    await next();
    return undefined;
  });
}
