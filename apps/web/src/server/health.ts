import 'server-only';
import { container } from './container';
import { logger } from './log';

const log = logger('health');
const TIMEOUT_MS = 4_000;

/**
 * Can the app answer people? It starts what the first request would start (configuration, database,
 * jobs) and asks the database something. The ticket system and the AI are left out on purpose:
 * the app keeps working without them, and restarting it would not bring them back.
 */
export async function health(): Promise<Response> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${TIMEOUT_MS} ms`)), TIMEOUT_MS);
  });
  try {
    await Promise.race([container().then((c) => c.ping()), timeout]);
    return Response.json({ status: 'ok' }, { headers: { 'cache-control': 'no-store' } });
  } catch (err) {
    log.error('the app cannot answer', {}, err);
    return Response.json({ status: 'unavailable' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  } finally {
    clearTimeout(timer);
  }
}
