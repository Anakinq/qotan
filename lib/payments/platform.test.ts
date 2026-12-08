import { createHmac } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createCheckoutSession,
  getPlatformPaystackConfig,
  processPaystackWebhook,
  verifyPaystackWebhookRequest,
  verifyPaystackWebhookSignature,
} from './platform'

afterEach(() => vi.unstubAllGlobals())

describe('platform Paystack configuration', () => {
  it('accepts only a key that matches the selected mode', () => {
    expect(getPlatformPaystackConfig({ PAYSTACK_MODE: 'test', PAYSTACK_SECRET_KEY: 'sk_test_demo' }))
      .toMatchObject({ mode: 'test', secretKey: 'sk_test_demo' })
    expect(getPlatformPaystackConfig({ PAYSTACK_MODE: 'test', PAYSTACK_SECRET_KEY: 'sk_live_demo' })).toBeNull()
    expect(getPlatformPaystackConfig({ PAYSTACK_MODE: 'live', PAYSTACK_SECRET_KEY: 'sk_test_demo' })).toBeNull()
    expect(getPlatformPaystackConfig({ PAYSTACK_MODE: 'live', PAYSTACK_SECRET_KEY: 'sk_live_demo' }))
      .toMatchObject({ mode: 'live' })
    expect(getPlatformPaystackConfig({})).toBeNull()
  })

  it('checks webhook signatures safely, including malformed lengths', () => {
    const body = '{"event":"charge.success"}'
    const key = 'sk_test_example_only'
    const signature = createHmac('sha512', key).update(body).digest('hex')

    expect(verifyPaystackWebhookSignature(body, signature, key)).toBe(true)
    expect(verifyPaystackWebhookSignature(body, 'bad', key)).toBe(false)
    expect(verifyPaystackWebhookSignature(body, null, key)).toBe(false)
  })

  it('accepts the timestamped Paystack signing-secret header and rejects stale timestamps', () => {
    const body = '{"event":"charge.success"}'
    const signingSecret = 'whsec_test_example_only'
    const timestamp = '1700000000'
    const digest = createHmac('sha512', signingSecret).update(`${timestamp}.${body}`).digest('hex')
    const headers = new Headers({ 'paystack-signature': `t=${timestamp},v1=whk_demo:${digest}` })
    const config = getPlatformPaystackConfig({
      PAYSTACK_MODE: 'test',
      PAYSTACK_SECRET_KEY: 'sk_test_demo',
      PAYSTACK_WEBHOOK_SECRET: signingSecret,
    })!

    expect(verifyPaystackWebhookRequest(body, headers, config, 1_700_000_000_000)).toBe(true)
    expect(verifyPaystackWebhookRequest(body, headers, config, 1_700_000_301_000)).toBe(false)
  })
})

describe('createCheckoutSession', () => {
  it('sends the NGN plan price in kobo and records a pending subscription', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      status: true,
      data: { authorization_url: 'https://checkout.paystack.com/example', access_code: 'access-1' },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)

    const inserts: Array<{ table: string; row: Record<string, unknown> }> = []
    const admin = {
      from: vi.fn((table: string) => ({
        insert: vi.fn(async (row: Record<string, unknown>) => {
          inserts.push({ table, row })
          return { error: null }
        }),
      })),
    } as unknown as SupabaseClient
    const config = getPlatformPaystackConfig({ PAYSTACK_MODE: 'test', PAYSTACK_SECRET_KEY: 'sk_test_demo' })!

    const result = await createCheckoutSession(admin, config, {
      businessId: 'business-1',
      planCode: 'starter',
      planId: 'plan-1',
      amountNgn: 15_000,
      billingInterval: 'month',
      customerEmail: 'owner@example.test',
      successUrl: 'https://qotan.example.test/owner/subscriptions?upgrade=success',
      cancelUrl: 'https://qotan.example.test/owner/subscriptions?upgrade=cancelled',
    })

    const requestInit = fetchMock.mock.calls[0]?.[1] as { body?: string } | undefined
    const payload = JSON.parse(String(requestInit?.body))
    expect(payload.amount).toBe(1_500_000)
    expect(payload.currency).toBe('NGN')
    expect(payload.reference).toBe(result.reference)
    expect(payload.metadata).toMatchObject({ businessId: 'business-1', planCode: 'starter', planId: 'plan-1' })
    expect(inserts).toEqual([{
      table: 'subscriptions',
      row: {
        business_id: 'business-1',
        plan_id: 'plan-1',
        status: 'pending',
        provider: 'paystack',
        provider_reference: result.reference,
      },
    }])
    expect(result.authorizationUrl).toBe('https://checkout.paystack.com/example')
  })

  it('does not initialize a checkout for a zero-priced plan', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const admin = { from: vi.fn() } as unknown as SupabaseClient
    const config = getPlatformPaystackConfig({ PAYSTACK_MODE: 'test', PAYSTACK_SECRET_KEY: 'sk_test_demo' })!

    await expect(createCheckoutSession(admin, config, {
      businessId: 'business-1',
      planCode: 'free_trial',
      planId: 'plan-free',
      amountNgn: 0,
      billingInterval: 'month',
      customerEmail: 'owner@example.test',
      successUrl: 'https://qotan.example.test/owner/subscriptions?upgrade=success',
      cancelUrl: 'https://qotan.example.test/owner/subscriptions?upgrade=cancelled',
    })).rejects.toThrow('positive, valid plan price')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('processPaystackWebhook', () => {
  it('activates a pending subscription only after Paystack verifies the exact plan amount', async () => {
    const subscription = { id: 'subscription-1', business_id: 'business-1', plan_id: 'plan-1', status: 'pending' }
    const plan = { code: 'starter', price_ngn: 15_000, billing_interval: 'month' }
    const updates: Array<Record<string, unknown>> = []
    const inserts: Array<{ table: string; row: Record<string, unknown> }> = []

    const admin = {
      from: vi.fn((table: string) => {
        const builder: Record<string, any> = {
          select: vi.fn(() => builder),
          eq: vi.fn(() => builder),
          maybeSingle: vi.fn(async () => ({ data: table === 'plans' ? plan : subscription, error: null })),
          update: vi.fn((row: Record<string, unknown>) => {
            updates.push(row)
            return builder
          }),
          insert: vi.fn(async (row: Record<string, unknown>) => {
            inserts.push({ table, row })
            return { error: null }
          }),
          then: (resolve: (value: { error: null }) => unknown, reject: (error: unknown) => unknown) =>
            Promise.resolve({ error: null }).then(resolve, reject),
        }
        return builder
      }),
    } as unknown as SupabaseClient
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      status: true,
      data: {
        id: 987654,
        reference: 'sub_business-1_attempt-1',
        status: 'success',
        amount: 1_500_000,
        currency: 'NGN',
        customer: { customer_code: 'CUS_demo' },
        metadata: { businessId: 'business-1', planId: 'plan-1', planCode: 'starter' },
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    const config = getPlatformPaystackConfig({ PAYSTACK_MODE: 'test', PAYSTACK_SECRET_KEY: 'sk_test_demo' })!

    const result = await processPaystackWebhook(admin, config, {
      event: 'charge.success',
      data: { reference: 'sub_business-1_attempt-1' },
    })

    expect(result).toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.paystack.co/transaction/verify/sub_business-1_attempt-1',
      expect.objectContaining({ headers: { Authorization: 'Bearer sk_test_demo' } }),
    )
    expect(updates[0]).toMatchObject({ status: 'active', provider_customer_id: 'CUS_demo' })
    expect(inserts[0]).toMatchObject({
      table: 'platform_subscription_events',
      row: { business_id: 'business-1', subscription_id: 'subscription-1', event_type: 'charge.success', processed: true },
    })
    expect(JSON.stringify(inserts[0].row.payload)).not.toContain('CUS_demo')
  })

  it('does not activate a subscription when the verified amount differs from the plan', async () => {
    const subscription = { id: 'subscription-1', business_id: 'business-1', plan_id: 'plan-1', status: 'pending' }
    const plan = { code: 'starter', price_ngn: 15_000, billing_interval: 'month' }
    const updates: Array<Record<string, unknown>> = []
    const admin = {
      from: vi.fn((table: string) => {
        const builder: Record<string, any> = {
          select: vi.fn(() => builder),
          eq: vi.fn(() => builder),
          maybeSingle: vi.fn(async () => ({ data: table === 'plans' ? plan : subscription, error: null })),
          update: vi.fn((row: Record<string, unknown>) => {
            updates.push(row)
            return builder
          }),
          then: (resolve: (value: { error: null }) => unknown, reject: (error: unknown) => unknown) =>
            Promise.resolve({ error: null }).then(resolve, reject),
        }
        return builder
      }),
    } as unknown as SupabaseClient
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      status: true,
      data: { reference: 'sub_business-1_attempt-1', status: 'success', amount: 100, currency: 'NGN' },
    }), { status: 200 })))
    const config = getPlatformPaystackConfig({ PAYSTACK_MODE: 'test', PAYSTACK_SECRET_KEY: 'sk_test_demo' })!

    const result = await processPaystackWebhook(admin, config, {
      event: 'charge.success',
      data: { reference: 'sub_business-1_attempt-1' },
    })

    expect(result.ok).toBe(false)
    expect(updates).toHaveLength(0)
  })
})
