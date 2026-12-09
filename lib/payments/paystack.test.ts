import { describe, expect, it, vi } from 'vitest'

import {
  PaystackError,
  fromKobo,
  generatePaymentReference,
  initializePaystackTransaction,
  toKobo,
  verifyPaystackTransaction,
} from './paystack'

describe('toKobo / fromKobo', () => {
  it('converts major units to kobo with rounding', () => {
    expect(toKobo(2500)).toBe(250000)
    expect(toKobo(2500.5)).toBe(250050)
    expect(toKobo(19.999)).toBe(2000)
    expect(fromKobo(2500)).toBe(25)
  })

  it('rejects invalid amounts', () => {
    expect(() => toKobo(-1)).toThrow(PaystackError)
    expect(() => toKobo(Number.NaN)).toThrow(PaystackError)
  })
})

describe('generatePaymentReference', () => {
  it('builds a recognizable, unique per-call reference', () => {
    const a = generatePaymentReference('QTN-20260701-00001')
    const b = generatePaymentReference('QTN-20260701-00001')
    expect(a).toMatch(/^qtn_QTN2026070100001_/)
    expect(a).not.toBe(b)
  })

  it('falls back to an order token when the number is empty', () => {
    expect(generatePaymentReference('***')).toMatch(/^qtn_order_/)
  })
})

describe('initializePaystackTransaction', () => {
  it('posts to Paystack and returns the authorization URL', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: { method: string; headers: Record<string, string>; body?: string }) => ({
      ok: true,
      status: 200,
      json: async () => ({
        status: true,
        data: { authorization_url: 'https://checkout.paystack.com/abc', access_code: 'ac_1', reference: 'ref-1' },
      }),
    }))

    const result = await initializePaystackTransaction({
      secretKey: 'sk_test_x',
      email: 'buyer@example.com',
      amountKobo: 500000,
      currency: 'NGN',
      reference: 'ref-1',
      fetchImpl: fetchImpl as never,
    })

    expect(result.authorizationUrl).toBe('https://checkout.paystack.com/abc')
    expect(result.accessCode).toBe('ac_1')
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe('https://api.paystack.co/transaction/initialize')
    expect(init.method).toBe('POST')
    expect(init.headers.Authorization).toBe('Bearer sk_test_x')
    expect(JSON.parse(init.body as string)).toMatchObject({ email: 'buyer@example.com', amount: 500000, currency: 'NGN' })
  })

  it('throws a configuration error without a secret key', async () => {
    await expect(
      initializePaystackTransaction({ secretKey: '', email: 'a@b.co', amountKobo: 1, currency: 'NGN', reference: 'r' }),
    ).rejects.toMatchObject({ code: 'configuration' })
  })

  it('throws invalid_request for a bad email or amount', async () => {
    await expect(
      initializePaystackTransaction({ secretKey: 'sk', email: 'nope', amountKobo: 1, currency: 'NGN', reference: 'r' }),
    ).rejects.toMatchObject({ code: 'invalid_request' })
  })

  it('surfaces provider rejection messages', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ status: false, message: 'Invalid key' }) }))
    await expect(
      initializePaystackTransaction({
        secretKey: 'sk',
        email: 'a@b.co',
        amountKobo: 100,
        currency: 'NGN',
        reference: 'r',
        fetchImpl: fetchImpl as never,
      }),
    ).rejects.toMatchObject({ code: 'provider', message: 'Invalid key', status: 400 })
  })

  it('wraps network failures', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('ECONNREFUSED')
    })
    await expect(
      initializePaystackTransaction({
        secretKey: 'sk',
        email: 'a@b.co',
        amountKobo: 100,
        currency: 'NGN',
        reference: 'r',
        fetchImpl: fetchImpl as never,
      }),
    ).rejects.toMatchObject({ code: 'network' })
  })
})

describe('verifyPaystackTransaction', () => {
  it('returns parsed verification data', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: { method: string; headers: Record<string, string> }) => ({
      ok: true,
      status: 200,
      json: async () => ({
        status: true,
        data: { status: 'success', amount: 500000, currency: 'NGN', reference: 'ref-1', paid_at: '2026-07-01T10:00:00Z' },
      }),
    }))

    const result = await verifyPaystackTransaction({ secretKey: 'sk', reference: 'ref-1', fetchImpl: fetchImpl as never })
    expect(result.success).toBe(true)
    expect(result.status).toBe('success')
    expect(result.amountKobo).toBe(500000)
    expect(result.paidAt).toBe('2026-07-01T10:00:00Z')
    const [url] = fetchImpl.mock.calls[0]
    expect(url).toBe('https://api.paystack.co/transaction/verify/ref-1')
  })

  it('requires a reference', async () => {
    await expect(verifyPaystackTransaction({ secretKey: 'sk', reference: '' })).rejects.toMatchObject({ code: 'invalid_request' })
  })
})
