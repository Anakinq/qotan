import { describe, expect, it, vi } from 'vitest'

import {
  buildCustomerEmail,
  createPaymentLink,
  isOrderPayable,
  type PaymentLinkDeps,
} from './service'

function deps(overrides: Partial<PaymentLinkDeps> = {}): PaymentLinkDeps {
  return {
    getSecretKey: vi.fn(async () => 'sk_test_x'),
    initialize: vi.fn(async () => ({ authorizationUrl: 'https://pay/x', accessCode: 'ac', reference: 'ref-1' })),
    recordIntent: vi.fn(async () => ({ ok: true })),
    ...overrides,
  } as unknown as PaymentLinkDeps
}

describe('isOrderPayable', () => {
  it('blocks cancelled and already-settled orders', () => {
    expect(isOrderPayable({ status: 'cancelled', payment_status: 'unpaid' })).toBe(false)
    expect(isOrderPayable({ status: 'pending', payment_status: 'paid' })).toBe(false)
    expect(isOrderPayable({ status: 'pending', payment_status: 'refunded' })).toBe(false)
    expect(isOrderPayable({ status: 'pending', payment_status: 'unpaid' })).toBe(true)
    expect(isOrderPayable({ status: 'confirmed', payment_status: 'failed' })).toBe(true)
  })
})

describe('buildCustomerEmail', () => {
  it('keeps a valid email and synthesizes one otherwise', () => {
    expect(buildCustomerEmail('buyer@example.com', { order_number: 'QTN-1' })).toBe('buyer@example.com')
    expect(buildCustomerEmail(null, { order_number: 'QTN-20260701-00001' })).toBe('order+qtn2026070100001@qotan.app')
    expect(buildCustomerEmail('not-an-email', { order_number: 'QTN-1' })).toBe('order+qtn1@qotan.app')
  })
})

describe('createPaymentLink', () => {
  it('creates a link using the order amount server-side', async () => {
    const depsObj = deps()
    const result = await createPaymentLink({} as never, { businessId: 'b-1', order: { id: 'o-1', order_number: 'QTN-1', total: 5000, currency: 'NGN', status: 'pending', payment_status: 'unpaid', customer_id: 'c-1' }, customerEmail: 'buyer@example.com' }, depsObj)

    expect(result).toMatchObject({ ok: true, paymentLink: 'https://pay/x', orderNumber: 'QTN-1', amount: 5000, currency: 'NGN' })
    expect(depsObj.initialize).toHaveBeenCalledWith(expect.objectContaining({ amountKobo: 500000, email: 'buyer@example.com', reference: expect.stringMatching(/^qtn_/) }))
    expect(depsObj.initialize).toHaveBeenCalledWith(expect.objectContaining({ amountKobo: 500000, email: 'buyer@example.com' }))
    expect(depsObj.recordIntent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ businessId: 'b-1', orderId: 'o-1', provider: 'paystack' }))
  })

  it('fails softly and skips the provider when Paystack is not configured', async () => {
    const depsObj = deps({ getSecretKey: vi.fn(async () => null) })
    const result = await createPaymentLink({} as never, { businessId: 'b-1', order: { id: 'o-1', order_number: 'QTN-1', total: 10, currency: 'NGN', status: 'pending', payment_status: 'unpaid', customer_id: null }, customerEmail: null }, depsObj)

    expect(result).toEqual({ ok: false, reason: 'not_configured' })
    expect(depsObj.initialize).not.toHaveBeenCalled()
    expect(depsObj.recordIntent).not.toHaveBeenCalled()
  })

  it('refuses a non-payable order before touching credentials', async () => {
    const depsObj = deps()
    const result = await createPaymentLink({} as never, { businessId: 'b-1', order: { id: 'o-1', order_number: 'QTN-1', total: 10, currency: 'NGN', status: 'pending', payment_status: 'paid', customer_id: null }, customerEmail: null }, depsObj)

    expect(result).toEqual({ ok: false, reason: 'order_invalid' })
    expect(depsObj.getSecretKey).not.toHaveBeenCalled()
  })

  it('maps provider failures to provider_error', async () => {
    const depsObj = deps({
      initialize: vi.fn(async () => {
        throw new Error('boom')
      }),
    })
    const result = await createPaymentLink({} as never, { businessId: 'b-1', order: { id: 'o-1', order_number: 'QTN-1', total: 10, currency: 'NGN', status: 'pending', payment_status: 'unpaid', customer_id: null }, customerEmail: null }, depsObj)

    expect(result).toEqual({ ok: false, reason: 'provider_error' })
    expect(depsObj.recordIntent).not.toHaveBeenCalled()
  })

  it('maps a failed intent RPC to provider_error', async () => {
    const depsObj = deps({ recordIntent: vi.fn(async () => ({ ok: false, error: 'order_cancelled' })) })
    const result = await createPaymentLink({} as never, { businessId: 'b-1', order: { id: 'o-1', order_number: 'QTN-1', total: 10, currency: 'NGN', status: 'pending', payment_status: 'unpaid', customer_id: null }, customerEmail: null }, depsObj)

    expect(result).toEqual({ ok: false, reason: 'provider_error' })
  })
})
