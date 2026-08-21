import { describe, expect, it } from 'vitest'

import { classifyOutboundHttpStatus, parseRetryAfter } from './http'

describe('parseRetryAfter', () => {
  it('returns undefined for null/undefined', () => {
    expect(parseRetryAfter(null)).toBeUndefined()
    expect(parseRetryAfter(undefined)).toBeUndefined()
  })

  it('returns undefined for empty string', () => {
    expect(parseRetryAfter('')).toBeUndefined()
    expect(parseRetryAfter('   ')).toBeUndefined()
  })

  it('parses integer seconds', () => {
    expect(parseRetryAfter('30')).toBe(30)
    expect(parseRetryAfter('0')).toBe(1)
    expect(parseRetryAfter('1')).toBe(1)
    expect(parseRetryAfter('3600')).toBe(3600)
  })

  it('floors to a minimum of 1 second', () => {
    expect(parseRetryAfter('0')).toBe(1)
    expect(parseRetryAfter('-5')).toBe(1)
  })

  it('rounds up fractional seconds', () => {
    expect(parseRetryAfter('2.5')).toBe(3)
    expect(parseRetryAfter('0.1')).toBe(1)
  })

  it('parses HTTP-date format', () => {
    const futureDate = new Date(Date.now() + 60_000).toUTCString()
    const result = parseRetryAfter(futureDate)
    expect(result).toBeGreaterThanOrEqual(59)
    expect(result).toBeLessThanOrEqual(61)
  })

  it('returns undefined for invalid values', () => {
    expect(parseRetryAfter('not-a-number')).toBeUndefined()
    expect(parseRetryAfter('abc')).toBeUndefined()
  })
})

describe('classifyOutboundHttpStatus', () => {
  it('returns auth error for 401', () => {
    const error = classifyOutboundHttpStatus(401)
    expect(error.code).toBe('OUTBOUND_AUTH')
    expect(error.retryable).toBe(false)
  })

  it('returns auth error for 403', () => {
    const error = classifyOutboundHttpStatus(403)
    expect(error.code).toBe('OUTBOUND_AUTH')
    expect(error.retryable).toBe(false)
  })

  it('returns invalid recipient for 404', () => {
    const error = classifyOutboundHttpStatus(404)
    expect(error.code).toBe('OUTBOUND_INVALID_RECIPIENT')
    expect(error.retryable).toBe(false)
  })

  it('returns rate limited for 429', () => {
    const error = classifyOutboundHttpStatus(429)
    expect(error.code).toBe('OUTBOUND_RATE_LIMITED')
    expect(error.retryable).toBe(true)
    expect(error.retryAfterSeconds).toBeUndefined()
  })

  it('carries retryAfterSeconds on 429 when provided', () => {
    const error = classifyOutboundHttpStatus(429, 120)
    expect(error.code).toBe('OUTBOUND_RATE_LIMITED')
    expect(error.retryAfterSeconds).toBe(120)
  })

  it('returns unavailable for 500', () => {
    const error = classifyOutboundHttpStatus(500)
    expect(error.code).toBe('OUTBOUND_UNAVAILABLE')
    expect(error.retryable).toBe(true)
  })

  it('returns unavailable for 503', () => {
    const error = classifyOutboundHttpStatus(503)
    expect(error.code).toBe('OUTBOUND_UNAVAILABLE')
    expect(error.retryable).toBe(true)
  })

  it('returns invalid request for other 4xx', () => {
    const error = classifyOutboundHttpStatus(400)
    expect(error.code).toBe('OUTBOUND_INVALID_REQUEST')
    expect(error.retryable).toBe(false)
  })
})
