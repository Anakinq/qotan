/**
 * Tool: get_order_status
 *
 * Returns order status information for a specific order or recent orders.
 */

import type { ToolDefinition, ToolContext, ToolResult } from '../types'

async function execute(ctx: ToolContext, params: Record<string, unknown>): Promise<ToolResult> {
  const { supabase, businessId, customerId } = ctx
  const orderNumber = params.order_number ? String(params.order_number) : null

  if (!customerId) {
    return {
      success: true,
      data: {
        hasOrders: false,
        message: 'Customer identity is not verified. Please provide an order number or verify the customer.',
      },
    }
  }

  let query = supabase
    .from('orders')
    .select('order_number, status, payment_status, total, currency, created_at')
    .eq('business_id', businessId)
    .eq('customer_id', customerId)

  if (orderNumber) {
    query = query.eq('order_number', orderNumber)
  }

  const { data } = await query.order('created_at', { ascending: false }).limit(orderNumber ? 1 : 5)

  const orders = (data ?? []).map((o) => ({
    orderNumber: o.order_number,
    status: o.status,
    paymentStatus: o.payment_status,
    total: o.total,
    currency: o.currency,
    createdAt: o.created_at,
  }))

  return {
    success: true,
    data: {
      hasOrders: orders.length > 0,
      orders,
      count: orders.length,
    },
  }
}

export const getOrderStatus: ToolDefinition = {
  name: 'get_order_status',
  description: 'Returns order status for a specific order number or recent orders for the customer. Use when the customer asks about their order status, tracking, or order details.',
  category: 'orders',
  requiresManager: false,
  parameterSchema: {
    type: 'object',
    properties: {
      order_number: { type: 'string', description: 'Specific order number to look up (e.g. QTN-20240101-00001)' },
    },
    required: [],
  },
  execute,
}
