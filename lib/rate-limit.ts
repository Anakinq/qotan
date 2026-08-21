/**
 * Process-local rate limiting using token buckets.
 *
 * This is NOT a distributed rate limiter — it guards one server process against
 * abuse.  Suitable for Next.js serverless functions (each instance has its own
 * bucket).  For multi-instance deployments, swap for a shared store.
 *
 * Bucket configuration is driven by environment variables with sensible
 * defaults, so limits can be tuned per-deployment without code changes.
 */

// ---------------------------------------------------------------------------
// Token bucket (reused from lib/ai/rate-limit.ts pattern)
// ---------------------------------------------------------------------------

class TokenBucket {
  private tokens: number
  private lastRefillMs: number

  constructor(
    private readonly capacity: number,
    private readonly refillPerSecond: number,
  ) {
    this.tokens = capacity
    this.lastRefillMs = Date.now()
  }

  take(nowMs: number = Date.now()): boolean {
    this.refill(nowMs)
    if (this.tokens >= 1) {
      this.tokens -= 1
      return true
    }
    return false
  }

  secondsUntilRefill(nowMs: number = Date.now()): number {
    this.refill(nowMs)
    return Math.max(0, Math.ceil((1 - this.tokens) / this.refillPerSecond))
  }

  private refill(nowMs: number): void {
    const elapsedSeconds = Math.max(0, (nowMs - this.lastRefillMs) / 1000)
    this.tokens = Math.min(this.capacity, this.tokens + elapsedSeconds * this.refillPerSecond)
    this.lastRefillMs = nowMs
  }
}

// ---------------------------------------------------------------------------
// Rate limiter factory
// ---------------------------------------------------------------------------

export interface RateLimitResult {
  allowed: boolean
  retryAfterSeconds: number
}

export interface ProcessRateLimiterOptions {
  /** Burst capacity per key. */
  capacity?: number
  /** Tokens refilled per second. */
  refillPerSecond?: number
  /** Maximum tracked keys; oldest evicted when exceeded. */
  maxEntries?: number
}

export interface ProcessRateLimiter {
  check(key: string): RateLimitResult
}

export function createProcessRateLimiter(options: ProcessRateLimiterOptions = {}): ProcessRateLimiter {
  const capacity = options.capacity ?? 30
  const refillPerSecond = options.refillPerSecond ?? 1
  const maxEntries = options.maxEntries ?? 10_000
  const buckets = new Map<string, TokenBucket>()

  return {
    check(key: string): RateLimitResult {
      let bucket = buckets.get(key)
      if (!bucket) {
        if (buckets.size >= maxEntries) {
          const oldest = buckets.keys().next().value
          if (oldest !== undefined) buckets.delete(oldest)
        }
        bucket = new TokenBucket(capacity, refillPerSecond)
        buckets.set(key, bucket)
      }
      if (bucket.take()) {
        return { allowed: true, retryAfterSeconds: 0 }
      }
      return { allowed: false, retryAfterSeconds: bucket.secondsUntilRefill() }
    },
  }
}

// ---------------------------------------------------------------------------
// Singleton rate limiters
// ---------------------------------------------------------------------------

function envInt(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

/**
 * Webhook rate limiter — protects externally-reachable webhook endpoints.
 * Keyed by `${businessId}:${channel}`.
 */
export const webhookRateLimiter = createProcessRateLimiter({
  capacity: envInt('WEBHOOK_RATE_LIMIT_CAPACITY', 60),
  refillPerSecond: envInt('WEBHOOK_RATE_LIMIT_REFILL_PER_SEC', 2),
})

/**
 * Auth rate limiter — protects login/signup endpoints.
 * Keyed by IP address.
 */
export const authRateLimiter = createProcessRateLimiter({
  capacity: envInt('AUTH_RATE_LIMIT_CAPACITY', 10),
  refillPerSecond: envInt('AUTH_RATE_LIMIT_REFILL_PER_SEC', 0.5),
})
