/**
 * Tool: create_payment_link
 *
 * Builds a Paystack payment link for an existing order so the customer can pay
 * online. The amount is always read from the order server-side — the model can
 * only choose *which* order, never the amount. The payment reference is recorded
 * through the payments RPC pattern.
 */

import { createPaymentLink, type PaymentLinkOrder } from '@/lib/payments'

import type { ToolDefinition, ToolContext, ToolResult } from '../types'

const ORDER_COLUMNS = 'id, order_number, total, currency, status, payment_status, customer_id'

function toPaymentOrder(row: Record<string, unknown>): PaymentLinkOrder {
  return {
    id: String(row.id),
    order_number: String(row.order_number),
    total: Number(row.total),
    currency: String(row.currency ?? 'NGN'),
    status: String(row.status),
    payment_status: String(row.payment_status),
    customer_id: row.customer_id ? String(row.customer_id) : null,
  }
}

async function execute(ctx: ToolContext, params: Record<string, unknown>): Promise<ToolResult> {
  const { admin, businessId, customerId } = ctx
  const orderNumber = params.order_number ? String(params.order_number).trim() : null

  let order: PaymentLinkOrder | null = null

  if (orderNumber) {
    let query = admin
      .from('orders')
      .select(ORDER_COLUMNS)
      .eq('business_id', businessId)
      .eq('order_number', orderNumber)

    // Customers can only pay their own orders when we know who they are.
    if (customerId) query = query.eq('customer_id', customerId)

    const { data } = await query.maybeSingle()
    if (data) order = toPaymentOrder(data as Record<string, unknown>)
  } else if (customerId) {
    const { data } = await admin
      .from('orders')
      .select(ORDER_COLUMNS)
      .eq('business_id', businessId)
      .eq('customer_id', customerId)
      .order('created_at', { ascending: false })
      .limit(5)

    const rows = (data ?? []) as Record<string, unknown>[]
    const payable = rows.find(
      (row) => row.status !== 'cancelled' && (row.payment_status === 'unpaid' || row.payment_status === 'failed'),
    )
    if (payable) order = toPaymentOrder(payable)
  } else {
    return {
      success: true,
      data: {
        available: false,
        message:
          'I could not identify your account to find an order. Please share the order number you want to pay for.',
      },
    }
  }

  if (!order) {
    return {
      success: true,
      data: {
        available: false,
        message: 'No unpaid order was found. Please check the order number or ask the business to create the order first.',
      },
    }
  }

  if (order.status === 'cancelled') {
    return { success: false, error: 'This order has been cancelled, so it cannot be paid.' }
  }
  if (order.payment_status === 'paid' || order.payment_status === 'refunded') {
    return {
      success: true,
      data: {
        available: false,
        alreadyPaid: true,
        orderNumber: order.order_number,
        message: 'This order is already paid.',
      },
    }
  }

  let customerEmail: string | null = null
  if (order.customer_id) {
    const { data: customer } = await admin
      .from('customers')
      .select('email')
      .eq('id', order.customer_id)
      .eq('business_id', businessId)
      .maybeSingle()
    customerEmail = (customer as { email?: string | null } | null)?.email ?? null
  }

  const result = await createPaymentLink(admin, { businessId, order, customerEmail })

  if (!result.ok) {
    if (result.reason === 'not_configured') {
      return { success: false, error: 'Online payment is not available for this business right now. Please pay using the other payment methods.' }
    }
    if (result.reason === 'order_invalid') {
      return { success: false, error: 'This order cannot be paid online.' }
    }
    return { success: false, error: 'I could not create a payment link right now. Please try again shortly.' }
  }

  return {
    success: true,
    data: {
      available: true,
      paymentLink: result.paymentLink,
      reference: result.reference,
      orderNumber: result.orderNumber,
      amount: result.amount,
      currency: result.currency,
      message: 'Share this payment link with the customer so they can complete payment securely.',
    },
  }
}

export const createPaymentLinkTool: ToolDefinition = {
  name: 'create_payment_link',
  description:
    'Creates a secure Paystack payment link for an existing order so the customer can pay online. Use when the customer wants to pay for an order or asks for a payment link. The amount is always read from the order — never invent or pass an amount. Optionally pass order_number; otherwise the customer\'s most recent unpaid order is used.',
  category: 'operations',
  requiresManager: false,
  parameterSchema: {
    type: 'object',
    properties: {
      order_number: {
        type: 'string',
        description: 'Order number to pay for (e.g. QTN-20240101-00001). Optional.',
      },
    },
    required: [],
  },
  execute,
}
