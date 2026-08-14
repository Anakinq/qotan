/**
 * Lightweight AI rate limiting (process-local token buckets).
 *
 * This is NOT a distributed rate limiter — it guards one server process against
 * accidental runaway calls (e.g. a double-clicked "send" or a chat loop). The
 * integration point is `createConversationRateLimiter().check(key)`, so it can
 * be swapped for a shared store (Redis, etc.) when Qotan runs multi-instance.
 */

export interface RateLimitDecision {
  allowed: boolean
  retryAfterSeconds: number
}

export class TokenBucket {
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

export interface ConversationRateLimiterOptions {
  /** Burst capacity per (user, business) key. */
  capacity?: number
  /** Tokens refilled per second. */
  refillPerSecond?: number
  /** Maximum tracked keys; beyond this the oldest key is evicted. */
  maxEntries?: number
}

export interface ConversationRateLimiter {
  check(key: string): RateLimitDecision
}

export function createConversationRateLimiter(options: ConversationRateLimiterOptions = {}): ConversationRateLimiter {
  const capacity = options.capacity ?? 5
  const refillPerSecond = options.refillPerSecond ?? 0.2
  const maxEntries = options.maxEntries ?? 10_000
  const buckets = new Map<string, TokenBucket>()

  return {
    check(key: string): RateLimitDecision {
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

export const defaultConversationRateLimiter: ConversationRateLimiter = createConversationRateLimiter()
