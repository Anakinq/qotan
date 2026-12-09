/**
 * Payment-link orchestration (Phase 3.1).
 *
 * `createPaymentLink` takes an order that the caller has already resolved and
 * verified server-side, reads the business's Paystack key from Vault, initializes
 * a Paystack transaction for the order's own total, and records the reference
 * through the payments RPC pattern (public.record_payment_intent, service-role).
 *
 * The amount is never supplied by the model or the customer: it is read from the
 * order snapshot, and re-derived inside the RPC from the order row.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { logger } from '@/lib/logger'

import { getPaystackSecretKey } from './credentials'
import {
  generatePaymentReference,
  initializePaystackTransaction,
  toKobo,
} from './paystack'

export interface PaymentLinkOrder {
  id: string
  order_number: string
  total: number
  currency: string
  status: string
  payment_status: string
  customer_id: string | null
}

export type CreatePaymentLinkFailureReason =
  | 'order_not_found'
  | 'order_invalid'
  | 'not_configured'
  | 'provider_error'

export interface CreatePaymentLinkResult {
  ok: boolean
  reason?: CreatePaymentLinkFailureReason
  paymentLink?: string
  reference?: string
  orderNumber?: string
  amount?: number
  currency?: string
}

export interface RecordPaymentIntentInput {
  businessId: string
  orderId: string
  provider: string
  providerReference: string
}

export interface RecordPaymentIntentResult {
  ok: boolean
  error?: string
}

/**
 * Record a pending payment intent through the service-role RPC. The amount is
 * read from the order inside the database, never supplied here.
 */
export async function recordPaymentIntent(
  admin: SupabaseClient,
  input: RecordPaymentIntentInput,
): Promise<RecordPaymentIntentResult> {
  const { data, error } = await admin.rpc('record_payment_intent', {
    p_business_id: input.businessId,
    p_order_id: input.orderId,
    p_provider: input.provider,
    p_provider_reference: input.providerReference,
  })

  if (error) {
    return { ok: false, error: error.message }
  }

  return (data ?? { ok: false, error: 'unknown_rpc_error' }) as RecordPaymentIntentResult
}

export interface FinalizePaymentInput {
  businessId: string
  provider: string
  providerReference: string
  status: 'successful' | 'failed'
  paidAt?: string | null
}

export interface FinalizePaymentResult {
  ok: boolean
  error?: string
  unchanged?: boolean
  orderId?: string
  paymentStatus?: string
}

/**
 * Settle a previously-recorded intent through the service-role RPC. Idempotent
 * by (business, provider, reference); the order is marked paid only on success
 * and never downgraded. Called by the Paystack webhook after it re-verifies the
 * transaction.
 */
export async function finalizePayment(
  admin: SupabaseClient,
  input: FinalizePaymentInput,
): Promise<FinalizePaymentResult> {
  const args: Record<string, unknown> = {
    p_business_id: input.businessId,
    p_provider: input.provider,
    p_provider_reference: input.providerReference,
    p_status: input.status,
  }
  if (input.paidAt) args.p_paid_at = input.paidAt

  const { data, error } = await admin.rpc('finalize_payment', args)

  if (error) {
    return { ok: false, error: error.message }
  }

  return (data ?? { ok: false, error: 'unknown_rpc_error' }) as FinalizePaymentResult
}

export interface PaymentLinkDeps {
  getSecretKey: typeof getPaystackSecretKey
  initialize: typeof initializePaystackTransaction
  recordIntent: typeof recordPaymentIntent
}

const defaultDeps: PaymentLinkDeps = {
  getSecretKey: getPaystackSecretKey,
  initialize: initializePaystackTransaction,
  recordIntent: recordPaymentIntent,
}

/**
 * Build an email suitable for Paystack. Prefers the customer's real email and
 * falls back to a deterministic, format-valid placeholder tied to the order.
 */
export function buildCustomerEmail(customerEmail: string | null, order: Pick<PaymentLinkOrder, 'order_number'>): string {
  if (customerEmail && /.+@.+\..+/.test(customerEmail.trim())) {
    return customerEmail.trim()
  }
  const token = order.order_number.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'order'
  return `order+${token}@qotan.app`
}

/** An order is payable when it is not cancelled and not already paid/refunded. */
export function isOrderPayable(order: Pick<PaymentLinkOrder, 'status' | 'payment_status'>): boolean {
  if (order.status === 'cancelled') return false
  if (order.payment_status === 'paid' || order.payment_status === 'refunded') return false
  return true
}

/**
 * Create a Paystack payment link for an existing order. The caller supplies the
 * already-resolved order row; `deps` is injectable for tests.
 */
export async function createPaymentLink(
  admin: SupabaseClient,
  input: { businessId: string; order: PaymentLinkOrder; customerEmail: string | null; callbackUrl?: string },
  deps: Partial<PaymentLinkDeps> = {},
): Promise<CreatePaymentLinkResult> {
  const { businessId, order } = input
  const resolved: PaymentLinkDeps = { ...defaultDeps, ...deps }

  if (!isOrderPayable(order)) {
    return { ok: false, reason: 'order_invalid' }
  }

  const secretKey = await resolved.getSecretKey(admin, businessId)
  if (!secretKey) {
    return { ok: false, reason: 'not_configured' }
  }

  const reference = generatePaymentReference(order.order_number)
  const currency = order.currency || 'NGN'

  let initialized
  try {
    initialized = await resolved.initialize({
      secretKey,
      email: buildCustomerEmail(input.customerEmail, order),
      amountKobo: toKobo(Number(order.total)),
      currency,
      reference,
      callbackUrl: input.callbackUrl,
      metadata: { businessId, orderId: order.id, orderNumber: order.order_number },
    })
  } catch (error) {
    logger.error('Paystack initialize failed', {
      businessId,
      orderId: order.id,
      code: error instanceof Error && 'code' in error ? String((error as { code?: unknown }).code) : 'unknown',
    })
    return { ok: false, reason: 'provider_error' }
  }

  const recorded = await resolved.recordIntent(admin, {
    businessId,
    orderId: order.id,
    provider: 'paystack',
    providerReference: initialized.reference,
  })

  if (!recorded.ok) {
    logger.error('Paystack intent record failed', { businessId, orderId: order.id, error: recorded.error })
    return { ok: false, reason: 'provider_error' }
  }

  return {
    ok: true,
    paymentLink: initialized.authorizationUrl,
    reference: initialized.reference,
    orderNumber: order.order_number,
    amount: Number(order.total),
    currency,
  }
}
