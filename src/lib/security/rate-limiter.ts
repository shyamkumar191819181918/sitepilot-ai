import 'server-only';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Lightweight single-process sliding-window burst limiter.
 *
 * Complements the durable PostgreSQL `usage_limits` daily quota by dampening
 * rapid duplicate requests within a single server instance. It does NOT replace
 * distributed rate limiting or durable database quotas in multi-instance production.
 */
export class InMemoryBurstRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly now: () => number = () => Date.now()
  ) {}

  check(key: string): RateLimitResult {
    const current = this.now();
    const cutoff = current - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);

    if (recent.length >= this.maxRequests) {
      this.hits.set(key, recent);
      const oldest = recent[0] ?? current;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - current) / 1000));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    recent.push(current);
    this.hits.set(key, recent);

    // Opportunistic pruning to prevent unbounded map growth across idle keys
    if (this.hits.size > 5000) {
      for (const [k, timestamps] of this.hits) {
        const active = timestamps.filter((ts) => ts > cutoff);
        if (active.length === 0) {
          this.hits.delete(k);
        } else {
          this.hits.set(k, active);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - recent.length),
      retryAfterSeconds: 0,
    };
  }
}

/**
 * Default per-process burst limiter for AI explanation requests:
 * at most 5 requests per 60 seconds per authenticated user.
 */
export const aiExplainBurstLimiter = new InMemoryBurstRateLimiter(5, 60_000);

/**
 * Default per-process burst limiter for fix proposal generation requests:
 * at most 5 requests per 60 seconds per authenticated user.
 */
export const fixGenerateBurstLimiter = new InMemoryBurstRateLimiter(5, 60_000);

/**
 * Default per-process burst limiter for fix approval/rejection/reopen requests:
 * at most 15 review actions per 60 seconds per authenticated user.
 */
export const fixReviewBurstLimiter = new InMemoryBurstRateLimiter(15, 60_000);
