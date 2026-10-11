/**
 * Post-payment settlement (Phase 3.2).
 *
 * Once a Paystack charge has been signature-verified and re-checked against the
 * provider, this runs the business side-effects of a successful payment:
 *   - confirm stock (atomic pending -> confirmed deduction, service-role RPC),
 *   - notify the owner (automation_notifications),
 *   - notify the customer through the outbound queue when their chat channel is
 *     known.
 *
 * Every step is best-effort and independently guarded: a failure in one never
 * prevents the others or rolls back the payment (the money is already settled).
 * Called only when the payment actually changes state, so Paystack retries do
 * not duplicate notifications.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { enqueueOperatorChannelOutbound } from '@/lib/channels/outbound/queue'
import type { ChannelType } from '@/lib/channels/types'
import { logger } from '@/lib/logger'

export interface SettlePaidOrderInput {
  businessId: string
  orderId: string
  orderNumber: string
  amount: number
  currency: string
  customerId: string | null
}

export interface ConfirmStockResult {
  ok: boolean
  error?: string
  status?: string
  product?: string
  available?: number
  skipped?: boolean
}

export interface CustomerRecipient {
  conversationId: string
  channelIdentityId: string
  channelConnectionId: string
  channel: ChannelType
}

export interface PaymentSettlementDeps {
  confirmStock: (admin: SupabaseClient, input: { businessId: string; orderId: string }) => Promise<ConfirmStockResult>
  notifyOwner: (
    admin: SupabaseClient,
    input: { businessId: string; orderNumber: string; amount: number; currency: string; stockError?: string },
  ) => Promise<void>
  notifyCustomer: (admin: SupabaseClient, input: SettlePaidOrderInput) => Promise<void>
}

function formatAmount(amount: number, currency: string): string {
  const symbol = currency === 'NGN' ? '₦' : `${currency} `
  return `${symbol}${Math.round(amount).toLocaleString('en-NG')}`
}

/** Confirm stock for a paid order through the service-role RPC. */
export async function confirmOrderStock(
  admin: SupabaseClient,
  input: { businessId: string; orderId: string },
): Promise<ConfirmStockResult> {
  const { data, error } = await admin.rpc('confirm_order_stock', {
    p_business_id: input.businessId,
    p_order_id: input.orderId,
  })

  if (error) {
    return { ok: false, error: error.message }
  }

  return (data ?? { ok: false, error: 'unknown_rpc_error' }) as ConfirmStockResult
}

/** Write a business notification (same table the automation engine uses). */
export async function notifyOwner(
  admin: SupabaseClient,
  input: { businessId: string; orderNumber: string; amount: number; currency: string; stockError?: string },
): Promise<void> {
  const money = formatAmount(input.amount, input.currency)
  const message = input.stockError
    ? `Order ${input.orderNumber} was paid (${money}) but stock could not be confirmed (${input.stockError}). Please restock or arrange a refund.`
    : `Order ${input.orderNumber} was paid (${money}). Stock was confirmed and the order moved to confirmed.`

  const { error } = await admin.from('automation_notifications').insert({
    business_id: input.businessId,
    rule_id: null,
    run_id: null,
    title: `Payment received — ${input.orderNumber}`,
    message,
    read: false,
  })

  if (error) {
    logger.error('Payment owner notification failed', { businessId: input.businessId, error: error.message })
  }
}

/**
 * Resolve where to reach a customer: their most recent conversation plus the
 * channel identity/connection for that customer. Returns null when the customer
 * has no reachable channel (e.g. web-only), so the caller simply skips the
 * message.
 */
export async function resolveCustomerRecipient(
  admin: SupabaseClient,
  input: { businessId: string; customerId: string },
): Promise<CustomerRecipient | null> {
  const { data: conversation } = await admin
    .from('ai_conversations')
    .select('id')
    .eq('business_id', input.businessId)
    .eq('customer_id', input.customerId)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!conversation) return null

  const { data: identity } = await admin
    .from('channel_identities')
    .select('id, channel, channel_connection_id')
    .eq('business_id', input.businessId)
    .eq('customer_id', input.customerId)
    .order('last_seen_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!identity) return null

  const row = identity as { id?: string; channel?: string; channel_connection_id?: string }
  if (!row.id || !row.channel || !row.channel_connection_id) return null

  return {
    conversationId: (conversation as { id: string }).id,
    channelIdentityId: row.id,
    channelConnectionId: row.channel_connection_id,
    channel: row.channel as ChannelType,
  }
}

/** Best-effort customer receipt message via the outbound queue. */
export async function notifyCustomer(admin: SupabaseClient, input: SettlePaidOrderInput): Promise<void> {
  if (!input.customerId) return

  const recipient = await resolveCustomerRecipient(admin, {
    businessId: input.businessId,
    customerId: input.customerId,
  })
  if (!recipient) return

  const result = await enqueueOperatorChannelOutbound(admin, {
    businessId: input.businessId,
    channelConnectionId: recipient.channelConnectionId,
    channel: recipient.channel,
    channelIdentityId: recipient.channelIdentityId,
    conversationId: recipient.conversationId,
    clientMessageId: crypto.randomUUID(),
    messageType: 'text',
    text: `Payment received for order ${input.orderNumber} — ${formatAmount(input.amount, input.currency)}. Thank you!`,
  })

  if (result.status === 'skipped') {
    logger.warn('Payment customer notification skipped (no recipient identity)', {
      businessId: input.businessId,
      orderId: input.orderId,
    })
  }
}

const defaultDeps: PaymentSettlementDeps = {
  confirmStock: confirmOrderStock,
  notifyOwner,
  notifyCustomer,
}

export interface SettlePaidOrderResult {
  stock: ConfirmStockResult
}

/**
 * Run the post-payment side effects. Never throws: each step is isolated so a
 * failure in notifications cannot undo the settled payment.
 */
export async function settlePaidOrder(
  admin: SupabaseClient,
  input: SettlePaidOrderInput,
  deps: Partial<PaymentSettlementDeps> = {},
): Promise<SettlePaidOrderResult> {
  const resolved: PaymentSettlementDeps = { ...defaultDeps, ...deps }

  let stock: ConfirmStockResult = { ok: false, error: 'not_attempted' }
  try {
    stock = await resolved.confirmStock(admin, { businessId: input.businessId, orderId: input.orderId })
  } catch (error) {
    stock = { ok: false, error: error instanceof Error ? error.message : 'unknown' }
  }

  const stockError = stock.ok ? undefined : (stock.error ?? 'unknown')

  try {
    await resolved.notifyOwner(admin, {
      businessId: input.businessId,
      orderNumber: input.orderNumber,
      amount: input.amount,
      currency: input.currency,
      stockError,
    })
  } catch (error) {
    logger.error('Payment owner notification threw', { businessId: input.businessId, error: error instanceof Error ? error.message : 'unknown' })
  }

  try {
    await resolved.notifyCustomer(admin, input)
  } catch (error) {
    logger.error('Payment customer notification threw', { businessId: input.businessId, error: error instanceof Error ? error.message : 'unknown' })
  }

  return { stock }
}
