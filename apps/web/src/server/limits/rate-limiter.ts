/**
 * Rate limit per key (e.g. employee), as a "token bucket": `limit` messages fit
 * in a row and one token comes back every `windowMs / limit`.
 * Whoever goes over the limit only waits for the next token (at 10 per minute, up to 6 s),
 * not the whole minute as in a fixed window.
 *
 * It lives in memory: enough for one process. With several instances, it would move to Redis.
 */
export type RateLimitResult = { readonly ok: true } | { readonly ok: false; readonly retryAfterSec: number };

export class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  constructor(
    /** Messages allowed in a row (and the total per window); 0 turns the limit off. */
    private readonly limit: number,
    private readonly windowMs: number = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Records an event and says whether it is within the limit. */
  hit(key: string): RateLimitResult {
    if (this.limit <= 0) return { ok: true };
    const t = this.now();
    const perMs = this.limit / this.windowMs;
    const bucket = this.buckets.get(key) ?? { tokens: this.limit, at: t };
    const tokens = Math.min(this.limit, bucket.tokens + (t - bucket.at) * perMs);
    if (tokens < 1) {
      this.buckets.set(key, { tokens, at: t });
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((1 - tokens) / perMs / 1000)) };
    }
    this.buckets.set(key, { tokens: tokens - 1, at: t });
    return { ok: true };
  }
}
