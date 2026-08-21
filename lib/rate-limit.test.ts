import { describe, expect, it, beforeEach, afterEach } from 'vitest'

import { createProcessRateLimiter } from '@/lib/rate-limit'

describe('process rate limiter', () => {
  let originalEnv: string | undefined

  beforeEach(() => {
    originalEnv = process.env.LOG_LEVEL
  })

  afterEach(() => {
    if (originalEnv !== undefined) {
      process.env.LOG_LEVEL = originalEnv
    } else {
      delete process.env.LOG_LEVEL
    }
  })

  it('permits requests within capacity', () => {
    const limiter = createProcessRateLimiter({ capacity: 3, refillPerSecond: 0 })
    expect(limiter.check('key1').allowed).toBe(true)
    expect(limiter.check('key1').allowed).toBe(true)
    expect(limiter.check('key1').allowed).toBe(true)
  })

  it('blocks requests beyond capacity', () => {
    const limiter = createProcessRateLimiter({ capacity: 2, refillPerSecond: 0 })
    expect(limiter.check('key1').allowed).toBe(true)
    expect(limiter.check('key1').allowed).toBe(true)
    expect(limiter.check('key1').allowed).toBe(false)
    expect(limiter.check('key1').retryAfterSeconds).toBeGreaterThan(0)
  })

  it('tracks keys independently', () => {
    const limiter = createProcessRateLimiter({ capacity: 1, refillPerSecond: 0 })
    expect(limiter.check('a').allowed).toBe(true)
    expect(limiter.check('b').allowed).toBe(true)
    expect(limiter.check('a').allowed).toBe(false)
    expect(limiter.check('b').allowed).toBe(false)
  })

  it('evicts oldest entry when maxEntries exceeded', () => {
    const limiter = createProcessRateLimiter({ capacity: 1, refillPerSecond: 0, maxEntries: 2 })
    limiter.check('k1')
    limiter.check('k2')
    limiter.check('k3')
    expect(limiter.check('k1').allowed).toBe(true)
  })

  it('refills tokens over time', () => {
    const limiter = createProcessRateLimiter({ capacity: 1, refillPerSecond: 0.5 })
    expect(limiter.check('k').allowed).toBe(true)
    expect(limiter.check('k').allowed).toBe(false)
    expect(limiter.check('k').retryAfterSeconds).toBe(2)
  })
})
