/**
 * Platform-level Paystack integration (Phase 9.7).
 *
 * Handles subscription checkout, webhook processing, and subscription management
 * using the platform-level Paystack secret key.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { logger } from '@/lib/logger'

const PAYSTACK_BASE_URL = 'https://api.paystack.co'

export interface PlatformPaystackConfig {
  secretKey: string
  webhookSecret: string | null
}

export interface CheckoutSessionInput {
  businessId: string
  planCode: string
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

/** Fetch platform Paystack config from Vault. */
export async function getPlatformPaystackConfig(admin: SupabaseClient): Promise<PlatformPaystackConfig | null> {
  const { data: config } = await admin
    .from('platform_paystack_config')
    .select('secret_key_secret_id, webhook_secret')
    .eq('active', true)
    .maybeSingle()

  if (!config) return null

  const { data: secret } = await admin.rpc('get_business_secret', {
    p_business_id: '00000000-0000-0000-0000-000000000000', // platform
    p_provider: 'paystack'
  })

  if (!secret) return null

  return {
    secretKey: secret as string,
    webhookSecret: config.webhook_secret,
  }
}

/** Create a Paystack checkout session for subscription upgrade. */
export async function createCheckoutSession(
  admin: SupabaseClient,
  config: PlatformPaystackConfig,
  input: CheckoutSessionInput,
): Promise<CheckoutSessionResult> {
  const payload = {
    email: input.customerEmail,
    amount: 0, // amount will be set via plan
    currency: 'NGN',
    reference: `sub_${input.businessId}_${Date.now()}`,
    callback_url: input.successUrl,
    metadata: {
      businessId: input.businessId,
      planCode: input.planCode,
      ...input.metadata,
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

  if (!response.ok || data.status !== true) {
    throw new Error(data.message ?? 'Failed to create checkout session')
  }

  return {
    authorizationUrl: data.data.authorization_url,
    accessCode: data.data.access_code,
    reference: data.data.reference,
  }
}

/** Verify a Paystack webhook signature. */
export function verifyPaystackWebhookSignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature || !secret) return false

  const crypto = require('crypto')
  const hash = crypto.createHmac('sha512', secret).update(rawBody).digest('hex')
  return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(signature))
}

/** Process a Paystack webhook event. */
export async function processPaystackWebhook(
  admin: SupabaseClient,
  config: PlatformPaystackConfig,
  event: WebhookEvent,
): Promise<{ ok: boolean; error?: string }> {
  // Store event for audit
  const { error: insertError } = await admin.from('platform_subscription_events').insert({
    event_type: event.event,
    business_id: null,
    provider: 'paystack',
    provider_event_id: event.data.id as string | null,
    payload: event.data,
  })

  if (insertError) {
    logger.error('Failed to store webhook event', { error: insertError.message })
  }

  // Process based on event type
  switch (event.event) {
    case 'charge.success':
      return handleChargeSuccess(admin, event.data)
    case 'subscription.create':
      return handleSubscriptionCreate(admin, event.data)
    case 'subscription.disable':
    case 'subscription.not_renew':
      return handleSubscriptionDisable(admin, event.data)
    case 'invoice.payment_failed':
      return handlePaymentFailed(admin, event.data)
    default:
      return { ok: true }
  }
}

async function handleChargeSuccess(admin: SupabaseClient, data: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
  const reference = data.reference as string
  const customer = data.customer as Record<string, unknown>
  const plan = data.plan as Record<string, unknown>

  if (!reference || !reference.startsWith('sub_')) {
    return { ok: true }
  }

  const businessId = reference.replace('sub_', '').split('_')[0]

  const { data: subscription } = await admin
    .from('subscriptions')
    .select('id, plan_id')
    .eq('business_id', businessId)
    .eq('provider', 'paystack')
    .eq('provider_reference', reference)
    .maybeSingle()

  if (subscription) {
    // Update existing subscription
    await admin
      .from('subscriptions')
      .update({
        status: 'active',
        provider_subscription_id: data.subscription_code as string,
        provider_customer_id: customer?.customer_code as string,
        updated_at: new Date().toISOString(),
      })
      .eq('id', subscription.id)
  } else {
    // Create new subscription record
    const { data: planData } = await admin
      .from('plans')
      .select('id')
      .eq('code', plan?.plan_code as string)
      .maybeSingle()

    if (planData) {
      await admin.from('subscriptions').insert({
        business_id: businessId,
        plan_id: planData.id,
        status: 'active',
        provider: 'paystack',
        provider_reference: reference,
        provider_subscription_id: data.subscription_code as string,
        provider_customer_id: customer?.customer_code as string,
        current_period_start: new Date().toISOString(),
        current_period_end: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      })
    }
  }

  return { ok: true }
}

async function handleSubscriptionCreate(_admin: SupabaseClient, _data: Record<string, unknown>): Promise<{ ok: boolean }> {
  // Similar to charge.success but for explicit subscription creation
  return { ok: true }
}

async function handleSubscriptionDisable(admin: SupabaseClient, data: Record<string, unknown>): Promise<{ ok: boolean }> {
  const subscriptionCode = data.subscription_code as string
  await admin
    .from('subscriptions')
    .update({ status: 'cancelled', cancel_at_period_end: true })
    .eq('provider_subscription_id', subscriptionCode)
  return { ok: true }
}

async function handlePaymentFailed(admin: SupabaseClient, _data: Record<string, unknown>): Promise<{ ok: boolean }> {
  const reference = _data.reference as string
  if (reference.startsWith('sub_')) {
    const businessId = reference.replace('sub_', '').split('_')[0]
    await admin
      .from('subscriptions')
      .update({ status: 'past_due' })
      .eq('business_id', businessId)
      .eq('provider', 'paystack')
      .eq('provider_reference', reference)
  }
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