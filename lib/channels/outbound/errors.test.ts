import { describe, expect, it } from 'vitest'

import {
  ChannelOutboundError,
  isRetryableOutboundCode,
  NON_RETRYABLE_OUTBOUND_CODES,
  RETRYABLE_OUTBOUND_CODES,
} from './errors'

describe('ChannelOutboundError factory methods', () => {
  it('auth() creates a non-retryable OUTBOUND_AUTH error', () => {
    const error = ChannelOutboundError.auth()
    expect(error).toBeInstanceOf(ChannelOutboundError)
    expect(error.code).toBe('OUTBOUND_AUTH')
    expect(error.retryable).toBe(false)
    expect(error.statusCode).toBe(401)
  })

  it('auth() accepts a custom message', () => {
    const error = ChannelOutboundError.auth('Custom auth message')
    expect(error.message).toBe('Custom auth message')
  })

  it('rateLimited() creates a retryable OUTBOUND_RATE_LIMITED error', () => {
    const error = ChannelOutboundError.rateLimited()
    expect(error.code).toBe('OUTBOUND_RATE_LIMITED')
    expect(error.retryable).toBe(true)
    expect(error.statusCode).toBe(429)
    expect(error.retryAfterSeconds).toBeUndefined()
  })

  it('rateLimited() carries retryAfterSeconds when provided', () => {
    const error = ChannelOutboundError.rateLimited('Rate limited', 429, 60)
    expect(error.retryAfterSeconds).toBe(60)
  })

  it('invalidRecipient() creates a non-retryable OUTBOUND_INVALID_RECIPIENT error', () => {
    const error = ChannelOutboundError.invalidRecipient()
    expect(error.code).toBe('OUTBOUND_INVALID_RECIPIENT')
    expect(error.retryable).toBe(false)
    expect(error.statusCode).toBe(400)
  })

  it('unavailable() creates a retryable OUTBOUND_UNAVAILABLE error', () => {
    const error = ChannelOutboundError.unavailable()
    expect(error.code).toBe('OUTBOUND_UNAVAILABLE')
    expect(error.retryable).toBe(true)
    expect(error.statusCode).toBe(503)
  })

  it('timeout() creates a retryable OUTBOUND_TIMEOUT error', () => {
    const error = ChannelOutboundError.timeout()
    expect(error.code).toBe('OUTBOUND_TIMEOUT')
    expect(error.retryable).toBe(true)
    expect(error.statusCode).toBe(504)
  })

  it('network() creates a retryable OUTBOUND_NETWORK error', () => {
    const error = ChannelOutboundError.network()
    expect(error.code).toBe('OUTBOUND_NETWORK')
    expect(error.retryable).toBe(true)
    expect(error.statusCode).toBe(502)
  })

  it('notConfigured() creates a non-retryable OUTBOUND_NOT_CONFIGURED error', () => {
    const error = ChannelOutboundError.notConfigured()
    expect(error.code).toBe('OUTBOUND_NOT_CONFIGURED')
    expect(error.retryable).toBe(false)
    expect(error.statusCode).toBe(500)
  })

  it('exhausted() creates a non-retryable OUTBOUND_EXHAUSTED error', () => {
    const error = ChannelOutboundError.exhausted()
    expect(error.code).toBe('OUTBOUND_EXHAUSTED')
    expect(error.retryable).toBe(false)
    expect(error.statusCode).toBe(500)
  })

  it('fromCode() creates an error with the specified code', () => {
    const error = ChannelOutboundError.fromCode('OUTBOUND_DELIVERY_FAILED', 'Generic failure', 500)
    expect(error.code).toBe('OUTBOUND_DELIVERY_FAILED')
    expect(error.message).toBe('Generic failure')
    expect(error.statusCode).toBe(500)
  })
})

describe('isRetryableOutboundCode', () => {
  it('returns true for all retryable codes', () => {
    for (const code of RETRYABLE_OUTBOUND_CODES) {
      expect(isRetryableOutboundCode(code)).toBe(true)
    }
  })

  it('returns false for all non-retryable codes', () => {
    for (const code of NON_RETRYABLE_OUTBOUND_CODES) {
      expect(isRetryableOutboundCode(code)).toBe(false)
    }
  })
})

describe('ChannelOutboundError constructor', () => {
  it('defaults retryable based on code when not explicitly set', () => {
    const retryable = new ChannelOutboundError('test', { code: 'OUTBOUND_RATE_LIMITED' })
    expect(retryable.retryable).toBe(true)

    const permanent = new ChannelOutboundError('test', { code: 'OUTBOUND_AUTH' })
    expect(permanent.retryable).toBe(false)
  })

  it('allows overriding retryable', () => {
    const error = new ChannelOutboundError('test', { code: 'OUTBOUND_RATE_LIMITED', retryable: false })
    expect(error.retryable).toBe(false)
  })

  it('defaults to OUTBOUND_DELIVERY_FAILED code', () => {
    const error = new ChannelOutboundError('test')
    expect(error.code).toBe('OUTBOUND_DELIVERY_FAILED')
  })

  it('carries retryAfterSeconds through constructor', () => {
    const error = new ChannelOutboundError('test', { retryAfterSeconds: 45 })
    expect(error.retryAfterSeconds).toBe(45)
  })
})
