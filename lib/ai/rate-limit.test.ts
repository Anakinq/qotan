import { describe, expect, it } from 'vitest'

import { createConversationRateLimiter, TokenBucket } from '@/lib/ai/rate-limit'

describe('TokenBucket', () => {
  it('allows a burst up to capacity', () => {
    const bucket = new TokenBucket(3, 1)
    expect(bucket.take(0)).toBe(true)
    expect(bucket.take(0)).toBe(true)
    expect(bucket.take(0)).toBe(true)
    expect(bucket.take(0)).toBe(false)
  })

  it('refills over time', () => {
    const bucket = new TokenBucket(1, 0.5)
    expect(bucket.take(0)).toBe(true)
    expect(bucket.take(0)).toBe(false)
    expect(bucket.take(2_000)).toBe(true)
  })

  it('reports seconds until refill', () => {
    const bucket = new TokenBucket(1, 0.5)
    bucket.take(0)
    expect(bucket.secondsUntilRefill(0)).toBe(2)
    expect(bucket.secondsUntilRefill(1_000)).toBe(1)
  })
})

describe('conversation rate limiter', () => {
  it('permits within capacity and blocks beyond it', () => {
    const limiter = createConversationRateLimiter({ capacity: 2, refillPerSecond: 0 })
    expect(limiter.check('u:b').allowed).toBe(true)
    expect(limiter.check('u:b').allowed).toBe(true)
    expect(limiter.check('u:b').allowed).toBe(false)
    expect(limiter.check('u:b').retryAfterSeconds).toBeGreaterThan(0)
  })

  it('tracks keys independently per user and business', () => {
    const limiter = createConversationRateLimiter({ capacity: 1, refillPerSecond: 0 })
    expect(limiter.check('userA:businessA').allowed).toBe(true)
    expect(limiter.check('userB:businessA').allowed).toBe(true)
    expect(limiter.check('userA:businessA').allowed).toBe(false)
  })

  it('caps tracked entries and evicts the oldest', () => {
    const limiter = createConversationRateLimiter({ capacity: 1, refillPerSecond: 0, maxEntries: 2 })
    limiter.check('k1')
    limiter.check('k2')
    limiter.check('k3')
    // k1 was evicted, so it gets a fresh bucket.
    expect(limiter.check('k1').allowed).toBe(true)
  })
})
