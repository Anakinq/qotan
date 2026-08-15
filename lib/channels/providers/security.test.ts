import { describe, expect, it } from 'vitest'

import { constantTimeEqual, hmacSha256Hex, readWebhookPayload, verifyHmacSha256Signature } from './security'

describe('constantTimeEqual', () => {
  it('returns true for identical strings', () => {
    expect(constantTimeEqual('secret-token-123', 'secret-token-123')).toBe(true)
  })

  it('returns false for different strings of different lengths', () => {
    expect(constantTimeEqual('abc', 'abcdef')).toBe(false)
  })

  it('returns false for different strings of the same length', () => {
    expect(constantTimeEqual('secret-a', 'secret-b')).toBe(false)
  })
})

describe('verifyHmacSha256Signature', () => {
  const secret = 'app-secret-value'
  const body = '{"hello":"world"}'

  it('accepts a valid sha256=<hex> signature', () => {
    const signature = `sha256=${hmacSha256Hex(secret, body)}`
    expect(verifyHmacSha256Signature(secret, signature, body)).toBe(true)
  })

  it('rejects an invalid signature', () => {
    const signature = `sha256=${hmacSha256Hex('wrong-secret', body)}`
    expect(verifyHmacSha256Signature(secret, signature, body)).toBe(false)
  })

  it('rejects a missing signature', () => {
    expect(verifyHmacSha256Signature(secret, null, body)).toBe(false)
  })

  it('rejects a signature with an unknown scheme', () => {
    const signature = `md5=${hmacSha256Hex(secret, body)}`
    expect(verifyHmacSha256Signature(secret, signature, body)).toBe(false)
  })

  it('rejects a signature without a scheme separator', () => {
    expect(verifyHmacSha256Signature(secret, 'deadbeef', body)).toBe(false)
  })

  it('rejects a tampered body', () => {
    const signature = `sha256=${hmacSha256Hex(secret, body)}`
    expect(verifyHmacSha256Signature(secret, signature, `${body}x`)).toBe(false)
  })
})

describe('readWebhookPayload', () => {
  it('reads and parses a JSON body once', async () => {
    const request = new Request('https://qotan.test/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ a: 1 }),
    })
    const payload = await readWebhookPayload(request)
    expect(payload.body).toEqual({ a: 1 })
    expect(payload.rawText).toBe('{"a":1}')
    expect(payload.contentType).toBe('application/json')
  })

  it('returns an empty object for an empty body', async () => {
    const request = new Request('https://qotan.test/webhook', { method: 'POST', body: '' })
    const payload = await readWebhookPayload(request)
    expect(payload.body).toEqual({})
  })

  it('rejects a non-JSON body', async () => {
    const request = new Request('https://qotan.test/webhook', { method: 'POST', body: 'not json' })
    await expect(readWebhookPayload(request)).rejects.toMatchObject({ code: 'CHANNEL_INPUT_INVALID' })
  })

  it('rejects an oversized body', async () => {
    const big = 'x'.repeat(1_000_001)
    const request = new Request('https://qotan.test/webhook', { method: 'POST', body: big })
    await expect(readWebhookPayload(request)).rejects.toMatchObject({ code: 'CHANNEL_INPUT_INVALID' })
  })
})
