/**
 * Platform-level Paystack integration (Phase 9.7).
 *
 * Handles subscription checkout, webhook processing, and subscription management
 * using the platform-level Paystack secret key.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'

import { logger } from '@/lib/logger'

const PAYSTACK_BASE_URL = 'https://api.paystack.co'

export interface PlatformPaystackConfig {
  secretKey: string
  mode: 'test' | 'live'
  /** Legacy x-paystack-signature uses the API secret key. */
  webhookSecret: string
  /** New Paystack-Signature uses the separate whsec_ signing secret. */
  webhookSigningSecret: string | null
}

export interface CheckoutSessionInput {
  businessId: string
  planCode: string
  planId: string
  amountNgn: number
  billingInterval: string
  customerEmail: string
  successUrl: string
  cancelUrl: string
  metadata?: Record<string, unknown>
}

export interface CheckoutSessionResult {
  authorizationUrl: string
  accessCode: string
  reference: string
}

export interface WebhookEvent {
  event: string
  data: Record<string, unknown>
}

/** Load the platform key from server-only environment configuration. */
export function getPlatformPaystackConfig(env: Record<string, string | undefined> = process.env): PlatformPaystackConfig | null {
  const secretKey = env.PAYSTACK_SECRET_KEY?.trim()
  const mode = (env.PAYSTACK_MODE?.trim().toLowerCase() || 'test') as 'test' | 'live'
  if (!secretKey || !['test', 'live'].includes(mode)) return null
  if (mode === 'test' && !secretKey.startsWith('sk_test_')) return null
  if (mode === 'live' && !secretKey.startsWith('sk_live_')) return null

  return {
    secretKey,
    mode,
    webhookSecret: secretKey,
    webhookSigningSecret: env.PAYSTACK_WEBHOOK_SECRET?.trim() || null,
  }
}

/** Create a Paystack checkout session for subscription upgrade. */
export async function createCheckoutSession(
  admin: SupabaseClient,
  config: PlatformPaystackConfig,
  input: CheckoutSessionInput,
): Promise<CheckoutSessionResult> {
  const amount = Math.round(input.amountNgn * 100)
  if (!Number.isFinite(input.amountNgn) || input.amountNgn <= 0 || !Number.isSafeInteger(amount)) {
    throw new Error('A positive, valid plan price is required')
  }

  const reference = `sub_${input.businessId}_${randomUUID()}`
  const payload = {
    email: input.customerEmail,
    amount,
    currency: 'NGN',
    reference,
    callback_url: input.successUrl,
    metadata: {
      ...input.metadata,
      businessId: input.businessId,
      planCode: input.planCode,
      planId: input.planId,
    },
    channels: ['card', 'bank', 'ussd', 'qr', 'mobile_money', 'bank_transfer'],
  }

  const response = await fetch(`${PAYSTACK_BASE_URL}/transaction/initialize`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.secretKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  })

  const data = await response.json()

  if (!response.ok || data.status !== true || !data.data?.authorization_url || !data.data?.access_code) {
    throw new Error('Paystack could not initialize this checkout')
  }

  const { error: pendingError } = await admin.from('subscriptions').insert({
    business_id: input.businessId,
    plan_id: input.planId,
    status: 'pending',
    provider: 'paystack',
    provider_reference: reference,
  })
  if (pendingError) throw new Error('Could not record the pending subscription')

  return {
    authorizationUrl: data.data.authorization_url,
    accessCode: data.data.access_code,
    reference,
  }
}

/** Verify a Paystack webhook signature. */
export function verifyPaystackWebhookSignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature || !secret || !/^[a-f0-9]{128}$/i.test(signature)) return false
  const expected = createHmac('sha512', secret).update(rawBody, 'utf8').digest()
  const supplied = Buffer.from(signature, 'hex')
  return supplied.length === expected.length && timingSafeEqual(expected, supplied)
}

/** Verify current timestamped Paystack signing secrets and legacy API-key signatures. */
export function verifyPaystackWebhookRequest(
  rawBody: string,
  headers: Pick<Headers, 'get'>,
  config: PlatformPaystackConfig,
  nowMs: number = Date.now(),
): boolean {
  const signingHeader = headers.get('paystack-signature')
  if (signingHeader && config.webhookSigningSecret) {
    const fields = signingHeader.split(',').map((part) => part.trim())
    const timestamp = fields.find((part) => part.startsWith('t='))?.slice(2)
    const seconds = Number(timestamp)
    if (timestamp && /^\d+$/.test(timestamp) && Number.isSafeInteger(seconds)
      && Math.abs(Math.floor(nowMs / 1000) - seconds) <= 300) {
      const expected = createHmac('sha512', config.webhookSigningSecret)
        .update(`${timestamp}.${rawBody}`, 'utf8')
        .digest()
      for (const field of fields.filter((part) => part.startsWith('v1='))) {
        const candidate = field.slice(3).split(':').at(-1) ?? ''
        if (!/^[a-f0-9]{128}$/i.test(candidate)) continue
        const supplied = Buffer.from(candidate, 'hex')
        if (supplied.length === expected.length && timingSafeEqual(expected, supplied)) return true
      }
    }
  }

  return verifyPaystackWebhookSignature(rawBody, headers.get('x-paystack-signature'), config.webhookSecret)
}

/** Process a Paystack webhook event. */
export async function processPaystackWebhook(
  admin: SupabaseClient,
  config: PlatformPaystackConfig,
  event: WebhookEvent,
): Promise<{ ok: boolean; error?: string }> {
  switch (event.event) {
    case 'charge.success':
      return handleChargeSuccess(admin, config, event.data)
    case 'charge.failed':
      return handleChargeFailed(admin, event.data)
    default:
      return { ok: true }
  }
}

interface VerifiedTransaction {
  id?: number | string
  reference: string
  status: string
  amount: number
  currency: string
  customer?: { customer_code?: string }
  metadata?: Record<string, unknown>
}

async function verifyPaystackTransaction(config: PlatformPaystackConfig, reference: string): Promise<VerifiedTransaction | null> {
  const response = await fetch(`${PAYSTACK_BASE_URL}/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${config.secretKey}` },
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || result?.status !== true || result.data?.status !== 'success') return null
  return result.data as VerifiedTransaction
}

function getPeriodEnd(start: Date, interval: string): Date {
  const end = new Date(start)
  if (interval === 'year') {
    const day = end.getUTCDate()
    end.setUTCDate(1)
    end.setUTCFullYear(end.getUTCFullYear() + 1)
    end.setUTCDate(Math.min(day, new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate()))
    return end
  }
  if (interval === 'week') {
    end.setUTCDate(end.getUTCDate() + 7)
    return end
  }
  if (interval === 'day') {
    end.setUTCDate(end.getUTCDate() + 1)
    return end
  }
  const day = end.getUTCDate()
  end.setUTCDate(1)
  end.setUTCMonth(end.getUTCMonth() + 1)
  end.setUTCDate(Math.min(day, new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate()))
  return end
}

async function recordPlatformSubscriptionEvent(
  admin: SupabaseClient,
  eventType: string,
  subscription: { id: string; business_id: string },
  transaction: VerifiedTransaction | Record<string, unknown>,
) {
  const safePayload = {
    reference: transaction.reference,
    amount: transaction.amount,
    currency: transaction.currency,
    status: transaction.status,
  }
  const { error } = await admin.from('platform_subscription_events').insert({
    event_type: eventType,
    business_id: subscription.business_id,
    subscription_id: subscription.id,
    provider: 'paystack',
    provider_event_id: transaction.id == null ? null : String(transaction.id),
    payload: safePayload,
    processed: true,
    processed_at: new Date().toISOString(),
  })
  if (error) logger.error('Failed to record Paystack subscription event', { error: error.message, businessId: subscription.business_id })
}

async function handleChargeSuccess(
  admin: SupabaseClient,
  config: PlatformPaystackConfig,
  eventData: Record<string, unknown>,
): Promise<{ ok: boolean; error?: string }> {
  const reference = typeof eventData.reference === 'string' ? eventData.reference : ''
  if (!reference.startsWith('sub_')) return { ok: true }

  const { data: subscription, error: subscriptionError } = await admin
    .from('subscriptions')
    .select('id, business_id, plan_id, status, provider_reference')
    .eq('provider', 'paystack')
    .eq('provider_reference', reference)
    .maybeSingle()
  if (subscriptionError || !subscription) return { ok: false, error: 'Payment reference is not recognized' }
  if (subscription.status === 'active') return { ok: true }
  if (subscription.status !== 'pending') return { ok: false, error: 'Subscription is not awaiting payment' }

  const { data: plan, error: planError } = await admin
    .from('plans')
    .select('code, price_ngn, billing_interval')
    .eq('id', subscription.plan_id)
    .maybeSingle()
  if (planError || !plan) return { ok: false, error: 'Subscription plan could not be verified' }

  const verified = await verifyPaystackTransaction(config, reference)
  if (!verified || verified.reference !== reference) return { ok: false, error: 'Paystack could not verify this payment' }
  const expectedAmount = Math.round(Number(plan.price_ngn) * 100)
  if (verified.amount !== expectedAmount || verified.currency !== 'NGN') {
    return { ok: false, error: 'Payment amount does not match the selected plan' }
  }
  const metadata = verified.metadata ?? {}
  if ((metadata.businessId && metadata.businessId !== subscription.business_id)
    || (metadata.planId && metadata.planId !== subscription.plan_id)
    || (metadata.planCode && metadata.planCode !== plan.code)) {
    return { ok: false, error: 'Payment metadata does not match the pending subscription' }
  }

  const now = new Date()
  const customer = verified.customer as { customer_code?: string } | undefined
  const { error: updateError } = await admin
    .from('subscriptions')
    .update({
      status: 'active',
      current_period_start: now.toISOString(),
      current_period_end: getPeriodEnd(now, String(plan.billing_interval || 'month')).toISOString(),
      provider_customer_id: customer?.customer_code ?? null,
      updated_at: now.toISOString(),
    })
    .eq('id', subscription.id)
    .eq('status', 'pending')
  if (updateError) return { ok: false, error: 'Could not activate the paid subscription' }

  await recordPlatformSubscriptionEvent(admin, 'charge.success', subscription, verified)
  return { ok: true }
}

async function handleChargeFailed(admin: SupabaseClient, eventData: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
  const reference = typeof eventData.reference === 'string' ? eventData.reference : ''
  if (!reference.startsWith('sub_')) return { ok: true }
  const { data: subscription } = await admin
    .from('subscriptions')
    .select('id, business_id, status')
    .eq('provider', 'paystack')
    .eq('provider_reference', reference)
    .maybeSingle()
  if (!subscription || subscription.status !== 'pending') return { ok: true }
  const { error } = await admin.from('subscriptions').update({ status: 'failed', updated_at: new Date().toISOString() }).eq('id', subscription.id).eq('status', 'pending')
  if (error) return { ok: false, error: 'Could not record the failed payment' }
  await recordPlatformSubscriptionEvent(admin, 'charge.failed', subscription, eventData)
  return { ok: true }
}

/** Create a Paystack customer for a business. */
export async function createPaystackCustomer(
  config: PlatformPaystackConfig,
  email: string,
  name: string,
  metadata?: Record<string, unknown>,
): Promise<{ customerCode: string; customerId: string }> {
  const response = await fetch(`${PAYSTACK_BASE_URL}/customer`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.secretKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, first_name: name, metadata }),
  })

  const data = await response.json()

  if (!response.ok || data.status !== true) {
    throw new Error(data.message ?? 'Failed to create Paystack customer')
  }

  return {
    customerCode: data.data.customer_code,
    customerId: data.data.id.toString(),
  }
}

/** Cancel a Paystack subscription. */
export async function cancelPaystackSubscription(
  config: PlatformPaystackConfig,
  subscriptionCode: string,
): Promise<void> {
  const response = await fetch(`${PAYSTACK_BASE_URL}/subscription/${subscriptionCode}/disable`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.secretKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ code: subscriptionCode, token: subscriptionCode }),
  })

  const data = await response.json()

  if (!response.ok || data.status !== true) {
    throw new Error(data.message ?? 'Failed to cancel subscription')
  }
}
