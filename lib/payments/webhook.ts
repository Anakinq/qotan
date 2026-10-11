/**
 * Paystack webhook handling (Phase 3.2).
 *
 * Flow, in order, so that nothing unverified is ever trusted:
 *   1. Parse the raw JSON body (raw text is what the signature covers).
 *   2. Resolve the business from OUR OWN payments ledger by provider reference
 *      (never from the payload's metadata).
 *   3. Verify the `x-paystack-signature` HMAC-SHA512 in constant time using that
 *      business's Vault secret key.
 *   4. Re-verify the transaction against Paystack's API (never trust the body's
 *      status alone) and confirm the amount matches the order.
 *   5. Settle the intent through the idempotent finalize_payment RPC.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'

import type { SupabaseClient } from '@supabase/supabase-js'

import { logger } from '@/lib/logger'

import { getPaystackSecretKey } from './credentials'
import { toKobo, verifyPaystackTransaction } from './paystack'
import { finalizePayment } from './service'
import { settlePaidOrder } from './settlement'

/** Constant-time HMAC-SHA512 verification of the raw request body. */
export function verifyPaystackSignature(rawBody: string, signature: string | null, secretKey: string): boolean {
  if (!signature || !secretKey) return false
  const expected = Buffer.from(createHmac('sha512', secretKey).update(rawBody, 'utf8').digest('hex'), 'utf8')
  const received = Buffer.from(signature, 'utf8')
  if (expected.length !== received.length) return false
  return timingSafeEqual(expected, received)
}

export interface PaystackWebhookDeps {
  getSecretKey: typeof getPaystackSecretKey
  verify: typeof verifyPaystackTransaction
  finalize: typeof finalizePayment
  settle: typeof settlePaidOrder
}

const defaultDeps: PaystackWebhookDeps = {
  getSecretKey: getPaystackSecretKey,
  verify: verifyPaystackTransaction,
  finalize: finalizePayment,
  settle: settlePaidOrder,
}

export interface WebhookResult {
  status: number
  body: Record<string, unknown>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

interface PaymentLookup {
  id: string
  business_id: string
  order_id: string
  amount: number
  currency: string
  status: string
}

export async function handlePaystackWebhook(
  admin: SupabaseClient,
  input: { rawBody: string; signature: string | null },
  deps: Partial<PaystackWebhookDeps> = {},
): Promise<WebhookResult> {
  const resolved: PaystackWebhookDeps = { ...defaultDeps, ...deps }

  let payload: unknown
  try {
    payload = JSON.parse(input.rawBody)
  } catch {
    return { status: 400, body: { error: 'invalid_json' } }
  }

  if (!isRecord(payload) || typeof payload.event !== 'string' || !isRecord(payload.data)) {
    return { status: 400, body: { error: 'invalid_payload' } }
  }

  const event = payload.event
  const data = payload.data as Record<string, unknown>
  const reference = typeof data.reference === 'string' ? data.reference.trim() : ''

  if (!reference) {
    return { status: 400, body: { error: 'missing_reference' } }
  }

  // Resolve the business from our ledger, not from the (unverified) payload.
  const { data: paymentData, error: lookupError } = await admin
    .from('payments')
    .select('id, business_id, order_id, amount, currency, status')
    .eq('provider', 'paystack')
    .eq('provider_reference', reference)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (lookupError) {
    logger.error('Paystack webhook payment lookup failed', { reference, error: lookupError.message })
    return { status: 500, body: { error: 'lookup_failed' } }
  }

  const payment = (paymentData as PaymentLookup | null) ?? null
  if (!payment) {
    logger.warn('Paystack webhook for unknown reference', { reference, event })
    return { status: 200, body: { received: true, ignored: 'unknown_reference' } }
  }

  const businessId = payment.business_id

  const secretKey = await resolved.getSecretKey(admin, businessId)
  if (!secretKey) {
    logger.error('Paystack webhook received but no secret configured', { businessId, reference })
    return { status: 200, body: { received: true, ignored: 'not_configured' } }
  }

  if (!verifyPaystackSignature(input.rawBody, input.signature, secretKey)) {
    logger.warn('Paystack webhook signature mismatch', { businessId, reference, event })
    return { status: 401, body: { error: 'invalid_signature' } }
  }

  if (event !== 'charge.success' && event !== 'charge.failed') {
    return { status: 200, body: { received: true, ignored: event } }
  }

  let verification
  try {
    verification = await resolved.verify({ secretKey, reference })
  } catch (error) {
    logger.error('Paystack webhook verification failed', {
      businessId,
      reference,
      error: error instanceof Error ? error.message : 'unknown',
    })
    // 500 so Paystack retries; we have not committed any state.
    return { status: 500, body: { error: 'verify_failed' } }
  }

  // Guard against a tampered/mismatched amount: never settle for the wrong sum.
  if (verification.amountKobo !== toKobo(Number(payment.amount))) {
    logger.error('Paystack webhook amount mismatch', {
      businessId,
      reference,
      expectedKobo: toKobo(Number(payment.amount)),
      receivedKobo: verification.amountKobo,
    })
    return { status: 200, body: { received: true, ignored: 'amount_mismatch' } }
  }

  // The event must agree with the provider's own verification.
  const settled = event === 'charge.success' && verification.success
  const status: 'successful' | 'failed' = settled ? 'successful' : 'failed'

  const finalize = await resolved.finalize(admin, {
    businessId,
    provider: 'paystack',
    providerReference: reference,
    status,
    paidAt: verification.paidAt,
  })

  if (!finalize.ok) {
    logger.error('Paystack webhook finalize failed', { businessId, reference, error: finalize.error })
    // Retryable unless the intent vanished (terminal).
    const terminal = finalize.error === 'payment_not_found'
    return { status: terminal ? 200 : 500, body: { received: true, error: finalize.error } }
  }

  // Run post-payment side effects only when this call actually changed state, so
  // provider retries do not duplicate notifications.
  if (status === 'successful' && !finalize.unchanged) {
    await runSettlement(admin, resolved, {
      businessId,
      orderId: payment.order_id,
      amount: Number(payment.amount),
      currency: payment.currency,
    })
  }

  return {
    status: 200,
    body: {
      received: true,
      ok: true,
      orderId: finalize.orderId,
      paymentStatus: finalize.paymentStatus,
    },
  }
}

async function runSettlement(
  admin: SupabaseClient,
  deps: PaystackWebhookDeps,
  payment: { businessId: string; orderId: string; amount: number; currency: string },
): Promise<void> {
  try {
    const { data } = await admin
      .from('orders')
      .select('order_number, customer_id')
      .eq('id', payment.orderId)
      .eq('business_id', payment.businessId)
      .maybeSingle()

    const order = (data as { order_number?: string; customer_id?: string | null } | null) ?? null

    await deps.settle(admin, {
      businessId: payment.businessId,
      orderId: payment.orderId,
      orderNumber: order?.order_number ?? '',
      amount: payment.amount,
      currency: payment.currency,
      customerId: order?.customer_id ?? null,
    })
  } catch (error) {
    // The payment is already settled; side effects must never fail the webhook.
    logger.error('Paystack webhook settlement failed', {
      businessId: payment.businessId,
      orderId: payment.orderId,
      error: error instanceof Error ? error.message : 'unknown',
    })
  }
}
