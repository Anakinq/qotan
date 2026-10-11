import { createHmac } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import { createFakeSupabase, type FakeDatabase } from '../../tests/helpers/fake-supabase-actions'

import { handlePaystackWebhook, verifyPaystackSignature } from './webhook'

const SECRET = 'sk_test_secret'

function sign(body: string, secret = SECRET): string {
  return createHmac('sha512', secret).update(body, 'utf8').digest('hex')
}

function freshDb(overrides: Record<string, unknown> = {}): FakeDatabase {
  return {
    payments: [
      {
        id: 'pay-1',
        business_id: 'b-1',
        order_id: 'o-1',
        amount: 5000,
        currency: 'NGN',
        status: 'pending',
        provider: 'paystack',
        provider_reference: 'ref-1',
        ...overrides,
      },
    ],
    orders: [],
    action_requests: [],
  }
}

function deps(overrides: Record<string, unknown> = {}) {
  return {
    getSecretKey: vi.fn(async () => SECRET),
    verify: vi.fn(async () => ({ status: 'success', success: true, amountKobo: 500000, currency: 'NGN', reference: 'ref-1', paidAt: '2026-07-01T10:00:00Z' })),
    finalize: vi.fn(async () => ({ ok: true, orderId: 'o-1', paymentStatus: 'paid' })),
    settle: vi.fn(async () => ({ stock: { ok: true } })),
    ...overrides,
  }
}

describe('verifyPaystackSignature', () => {
  it('accepts a correct HMAC-SHA512 signature', () => {
    const body = '{"a":1}'
    expect(verifyPaystackSignature(body, sign(body), SECRET)).toBe(true)
  })

  it('rejects a wrong signature, a short signature, and missing inputs', () => {
    const body = '{"a":1}'
    expect(verifyPaystackSignature(body, sign(body, 'other'), SECRET)).toBe(false)
    expect(verifyPaystackSignature(body, 'deadbeef', SECRET)).toBe(false)
    expect(verifyPaystackSignature(body, null, SECRET)).toBe(false)
    expect(verifyPaystackSignature(body, sign(body), '')).toBe(false)
    expect(verifyPaystackSignature('tampered', sign('original'), SECRET)).toBe(false)
  })
})

describe('handlePaystackWebhook', () => {
  it('verifies, re-checks the amount, and settles a successful charge', async () => {
    const db = freshDb()
    const d = deps()
    const body = JSON.stringify({ event: 'charge.success', data: { reference: 'ref-1', status: 'success' } })

    const result = await handlePaystackWebhook(createFakeSupabase(db), { rawBody: body, signature: sign(body) }, d as never)

    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ received: true, ok: true, orderId: 'o-1', paymentStatus: 'paid' })
    expect(d.verify).toHaveBeenCalledWith({ secretKey: SECRET, reference: 'ref-1' })
    expect(d.finalize).toHaveBeenCalledWith(expect.anything(), {
      businessId: 'b-1',
      provider: 'paystack',
      providerReference: 'ref-1',
      status: 'successful',
      paidAt: '2026-07-01T10:00:00Z',
    })
    expect(d.settle).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ businessId: 'b-1', orderId: 'o-1', amount: 5000, currency: 'NGN' }),
    )
  })

  it('does not run settlement again when the payment was already settled', async () => {
    const db = freshDb()
    const d = deps({ finalize: vi.fn(async () => ({ ok: true, unchanged: true, orderId: 'o-1', paymentStatus: 'paid' })) })
    const body = JSON.stringify({ event: 'charge.success', data: { reference: 'ref-1' } })

    const result = await handlePaystackWebhook(createFakeSupabase(db), { rawBody: body, signature: sign(body) }, d as never)

    expect(result.status).toBe(200)
    expect(d.settle).not.toHaveBeenCalled()
  })

  it('rejects a bad signature without calling the provider', async () => {
    const db = freshDb()
    const d = deps()
    const body = JSON.stringify({ event: 'charge.success', data: { reference: 'ref-1' } })

    const result = await handlePaystackWebhook(createFakeSupabase(db), { rawBody: body, signature: sign(body, 'wrong') }, d as never)

    expect(result.status).toBe(401)
    expect(result.body).toMatchObject({ error: 'invalid_signature' })
    expect(d.verify).not.toHaveBeenCalled()
    expect(d.finalize).not.toHaveBeenCalled()
  })

  it('acknowledges unknown references without touching credentials', async () => {
    const db = freshDb()
    const d = deps()
    const body = JSON.stringify({ event: 'charge.success', data: { reference: 'nope' } })

    const result = await handlePaystackWebhook(createFakeSupabase(db), { rawBody: body, signature: sign(body) }, d as never)

    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ received: true, ignored: 'unknown_reference' })
    expect(d.getSecretKey).not.toHaveBeenCalled()
  })

  it('refuses to settle when the verified amount disagrees with the order', async () => {
    const db = freshDb()
    const d = deps({ verify: vi.fn(async () => ({ status: 'success', success: true, amountKobo: 1, currency: 'NGN', reference: 'ref-1', paidAt: null })) })
    const body = JSON.stringify({ event: 'charge.success', data: { reference: 'ref-1' } })

    const result = await handlePaystackWebhook(createFakeSupabase(db), { rawBody: body, signature: sign(body) }, d as never)

    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ ignored: 'amount_mismatch' })
    expect(d.finalize).not.toHaveBeenCalled()
  })

  it('returns 500 so Paystack retries when verification throws', async () => {
    const db = freshDb()
    const d = deps({ verify: vi.fn(async () => { throw new Error('network') }) })
    const body = JSON.stringify({ event: 'charge.success', data: { reference: 'ref-1' } })

    const result = await handlePaystackWebhook(createFakeSupabase(db), { rawBody: body, signature: sign(body) }, d as never)

    expect(result.status).toBe(500)
    expect(result.body).toMatchObject({ error: 'verify_failed' })
  })

  it('settles a failed charge as failed', async () => {
    const db = freshDb()
    const d = deps({ verify: vi.fn(async () => ({ status: 'failed', success: false, amountKobo: 500000, currency: 'NGN', reference: 'ref-1', paidAt: null })) })
    const body = JSON.stringify({ event: 'charge.failed', data: { reference: 'ref-1' } })

    const result = await handlePaystackWebhook(createFakeSupabase(db), { rawBody: body, signature: sign(body) }, d as never)

    expect(result.status).toBe(200)
    expect(d.finalize).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: 'failed' }))
  })

  it('rejects malformed JSON', async () => {
    const result = await handlePaystackWebhook(createFakeSupabase(freshDb()), { rawBody: '{not json', signature: 'x' }, deps() as never)
    expect(result.status).toBe(400)
    expect(result.body).toMatchObject({ error: 'invalid_json' })
  })

  it('ignores unrelated events after verifying the signature', async () => {
    const db = freshDb()
    const d = deps()
    const body = JSON.stringify({ event: 'transfer.success', data: { reference: 'ref-1' } })

    const result = await handlePaystackWebhook(createFakeSupabase(db), { rawBody: body, signature: sign(body) }, d as never)

    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ ignored: 'transfer.success' })
    expect(d.finalize).not.toHaveBeenCalled()
  })
})
