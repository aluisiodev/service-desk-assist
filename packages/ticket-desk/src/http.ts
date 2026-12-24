import { z } from 'zod';
import { isTransientStatus, kindFromStatus, ServiceDeskError } from './errors';

export interface RetryInfo {
  readonly attempt: number;
  readonly delayMs: number;
  readonly reason: string;
  readonly method: string;
  readonly path: string;
}

/** Called before each new attempt (the agent records it in the trace). */
export type OnRetry = (info: RetryInfo) => void;

export interface JsonHttpOptions {
  readonly baseUrl: string;
  /** Sent on every request (authentication). */
  readonly headers: Readonly<Record<string, string>>;
  /** Maximum time per attempt. */
  readonly timeoutMs?: number;
  /** Extra attempts after the first one, only for transient failures. */
  readonly maxRetries?: number;
  /** Base of the exponential backoff. */
  readonly baseDelayMs?: number;
  /** Maximum wait between attempts (including one coming from Retry-After). */
  readonly maxDelayMs?: number;
  /** Finds the code and the message in an error body. Without it, `{ error: { code, message } }`. */
  readonly readError?: (body: unknown) => HttpErrorBody | undefined;
  readonly fetch?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly random?: () => number;
}

export interface HttpErrorBody {
  readonly code: string;
  readonly message: string;
  readonly details?: unknown;
}

export interface JsonRequest {
  readonly headers?: Readonly<Record<string, string>>;
  readonly query?: Readonly<Record<string, string | number | undefined>>;
  readonly body?: unknown;
  readonly idempotencyKey?: string | undefined;
  readonly onRetry?: OnRetry | undefined;
}

export type SendJson = <S extends z.ZodType>(
  schema: S,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  request?: JsonRequest,
) => Promise<z.output<S>>;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const ErrorBodySchema = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
});

const readStandardError = (body: unknown): HttpErrorBody | undefined => ErrorBodySchema.safeParse(body).data?.error;

/**
 * JSON over HTTP for unstable ticket systems, shared by the connectors.
 *
 * - Per-attempt timeout and retry with exponential backoff + jitter on 502/503/504,
 *   timeouts and network errors, honoring Retry-After.
 * - GET can always be repeated. A write is only repeated with an Idempotency-Key, so a connector
 *   must only send one to a system that uses it to avoid running the same operation twice.
 * - Every response is validated against the contract (zod) before it reaches the agent.
 */
export function createJsonHttp(options: JsonHttpOptions): SendJson {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 5_000;
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 300;
  const maxDelayMs = options.maxDelayMs ?? 4_000;
  const readError = options.readError ?? readStandardError;
  const doFetch = options.fetch ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;

  function backoff(attempt: number, retryAfterHeader: string | null): number {
    const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
    const fromHeader = Number.isFinite(retryAfterSec) ? retryAfterSec * 1000 : 0;
    const exponential = baseDelayMs * 2 ** (attempt - 1);
    const jitter = exponential * 0.25 * random();
    return Math.min(maxDelayMs, Math.max(fromHeader, exponential + jitter));
  }

  return async (schema, method, path, request = {}) => {
    const url = new URL(baseUrl + path);
    for (const [k, v] of Object.entries(request.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));

    const headers: Record<string, string> = { accept: 'application/json', ...options.headers, ...request.headers };
    if (request.idempotencyKey) headers['idempotency-key'] = request.idempotencyKey;
    if (request.body !== undefined) headers['content-type'] = 'application/json';

    const canRetry = method === 'GET' || request.idempotencyKey !== undefined;
    const attemptsAllowed = canRetry ? maxRetries + 1 : 1;
    let lastProblem = '';

    for (let attempt = 1; attempt <= attemptsAllowed; attempt++) {
      let response: Response;
      try {
        response = await doFetch(url, {
          method,
          headers,
          ...(request.body !== undefined ? { body: JSON.stringify(request.body) } : {}),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        lastProblem =
          err instanceof Error && err.name === 'TimeoutError' ? `timed out after ${timeoutMs} ms` : 'network failure';
        if (attempt < attemptsAllowed) {
          const delayMs = backoff(attempt, null);
          request.onRetry?.({ attempt, delayMs, reason: lastProblem, method, path });
          await sleep(delayMs);
          continue;
        }
        throw new ServiceDeskError('unavailable', `Ticket system unavailable (${lastProblem}).`, {
          attempts: attempt,
          cause: err,
        });
      }

      if (isTransientStatus(response.status) && attempt < attemptsAllowed) {
        lastProblem = `HTTP ${response.status}`;
        const delayMs = backoff(attempt, response.headers.get('retry-after'));
        request.onRetry?.({ attempt, delayMs, reason: lastProblem, method, path });
        await response.body?.cancel();
        await sleep(delayMs);
        continue;
      }

      const payload: unknown = await response.json().catch(() => undefined);
      if (!response.ok) {
        const error = readError(payload);
        throw new ServiceDeskError(kindFromStatus(response.status), error?.message ?? `HTTP ${response.status}`, {
          status: response.status,
          attempts: attempt,
          ...(error ? { code: error.code, details: error.details } : {}),
        });
      }

      const parsed = schema.safeParse(payload);
      if (!parsed.success) {
        const [issue] = parsed.error.issues;
        const where = issue ? ` ${issue.path.join('.') || 'body'}: ${issue.message}` : '';
        throw new ServiceDeskError(
          'invalid_response',
          `Unexpected ticket system response on ${method} ${path}.${where}`,
          { status: response.status, details: parsed.error.issues },
        );
      }
      return parsed.data;
    }
    // Unreachable: the loop always returns or throws.
    throw new ServiceDeskError('unavailable', 'Ticket system unavailable.');
  };
}
