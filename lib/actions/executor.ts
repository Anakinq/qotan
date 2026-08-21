/**
 * Action executors — the only place business mutations may be performed on
 * behalf of the AI. Every value that matters (product identity, price, stock,
 * order ownership, tenant) is re-derived from the database here; the RPCs from
 * Phase 2 remain the single authority for the actual mutation.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { rpcCreateOrder, rpcSetOrderNotes, rpcSetOrderStatus } from '@/lib/business/rpc'
import type { OrderStatus } from '@/lib/types/database'
import { dispatchAutomationEvent } from '@/lib/automation/dispatch-hook'

import type { ActionContext, ActionExecuteOutcome, ActionName, ActionRequestRowLike, ActionResult, CreateOrderParameters, CancelOrderParameters, UpdateOrderParameters } from './types'
import { ActionError, actionErrorFromRpcFailure } from './errors'
import { assertValidParameters, normalizeOrderNumber } from './validation'

export interface ResolvedOrderLine {
  sku: string
  productId: string
  name: string
  quantity: number
  unitPrice: number
  currency: string
}

export interface ResolvedOrder {
  id: string
  orderNumber: string
  status: OrderStatus
  paymentStatus: string
  total: number
  currency: string
}

/** Resolve proposed SKUs to this business's products (tenant + availability check). */
export async function resolveOrderLines(ctx: ActionContext, params: CreateOrderParameters): Promise<ResolvedOrderLine[]> {
  const skus = Array.from(new Set(params.items.map((item) => item.sku)))
  const { data, error } = await ctx.supabase
    .from('products')
    .select('id, name, sku, price, currency, status, availability')
    .in('sku', skus)
    .eq('business_id', ctx.businessId)

  if (error) {
    throw new ActionError('INTERNAL', 'Unable to verify the products.', { detail: error.message })
  }

  const bySku = new Map<string, (typeof data)[number]>()
  for (const product of data ?? []) {
    if (product.sku) bySku.set(product.sku, product)
  }

  const lines: ResolvedOrderLine[] = []
  for (const item of params.items) {
    const product = bySku.get(item.sku)
    if (!product) {
      throw new ActionError('PRODUCT_NOT_FOUND', `We could not find "${item.sku}" on the menu.`, { sku: item.sku })
    }
    if (product.status !== 'active' || product.availability !== 'available') {
      throw new ActionError('PRODUCT_UNAVAILABLE', `${product.name} is not available for ordering right now.`, { sku: item.sku, product: product.name })
    }
    lines.push({
      sku: item.sku,
      productId: product.id,
      name: product.name,
      quantity: item.quantity,
      unitPrice: product.price,
      currency: product.currency,
    })
  }
  return lines
}

/** Resolve an order number to a customer-owned order within the business. */
export async function resolveOrderByNumber(
  supabase: SupabaseClient,
  input: { businessId: string; customerId: string; orderNumber: string },
): Promise<ResolvedOrder | null> {
  const { data, error } = await supabase
    .from('orders')
    .select('id, order_number, status, payment_status, total, currency')
    .eq('business_id', input.businessId)
    .eq('customer_id', input.customerId)
    .eq('order_number', normalizeOrderNumber(input.orderNumber))
    .maybeSingle()

  if (error) {
    throw new ActionError('INTERNAL', 'Unable to verify the order.', { detail: error.message })
  }
  if (!data) return null

  return {
    id: data.id,
    orderNumber: data.order_number,
    status: data.status as OrderStatus,
    paymentStatus: data.payment_status,
    total: data.total,
    currency: data.currency,
  }
}

const CANCELLABLE_STATUSES: readonly OrderStatus[] = ['pending', 'confirmed', 'processing', 'ready']

async function executeCreateOrder(ctx: ActionContext, row: ActionRequestRowLike): Promise<ActionExecuteOutcome> {
  const params = assertValidParameters('CREATE_ORDER', row.parameters) as CreateOrderParameters
  const lines = await resolveOrderLines(ctx, params)

  const customerId = ctx.customerId
  if (!customerId) {
    throw new ActionError('CUSTOMER_NOT_VERIFIED', 'A verified customer identity is required to place an order.')
  }

  const create = await rpcCreateOrder(ctx.supabase, {
    businessId: ctx.businessId,
    customerId,
    items: lines.map((line) => ({ productId: line.productId, quantity: line.quantity })),
    notes: params.notes ?? null,
    currency: lines[0]?.currency,
  })
  if (!create.ok) throw actionErrorFromRpcFailure(create)

  // Auto-confirm so only the first buyer of the last unit succeeds (Part 30).
  // On failure, compensate: best-effort cancel the freshly created pending order.
  const confirm = await rpcSetOrderStatus(ctx.supabase, {
    businessId: ctx.businessId,
    orderId: create.order_id,
    status: 'confirmed',
  })
  if (!confirm.ok) {
    try {
      await rpcSetOrderStatus(ctx.supabase, { businessId: ctx.businessId, orderId: create.order_id, status: 'cancelled' })
    } catch {
      // best-effort compensation; the pending order may still be visible to staff
    }
    throw actionErrorFromRpcFailure(confirm)
  }

  // Automation dispatch: order.created
  dispatchAutomationEvent({
    supabase: ctx.supabase,
    businessId: ctx.businessId,
    triggerType: 'order.created',
    entityId: create.order_id,
    entityType: 'order',
    context: {
      orderNumber: create.order_number,
      total: create.total,
      currency: lines[0]?.currency ?? 'NGN',
      customerId,
    },
  })

  return {
    auditRecordId: create.order_id,
    result: {
      orderNumber: create.order_number,
      status: confirm.to ?? 'confirmed',
      subtotal: create.subtotal,
      discount: create.discount,
      total: create.total,
      currency: lines[0]?.currency ?? 'NGN',
      lines: lines.map((line) => ({ name: line.name, quantity: line.quantity, unitPrice: line.unitPrice })),
    },
  }
}

async function executeCancelOrder(ctx: ActionContext, row: ActionRequestRowLike): Promise<ActionExecuteOutcome> {
  const params = assertValidParameters('CANCEL_ORDER', row.parameters) as CancelOrderParameters
  const customerId = ctx.customerId
  if (!customerId) {
    throw new ActionError('CUSTOMER_NOT_VERIFIED', 'A verified customer identity is required to cancel an order.')
  }

  const order = await resolveOrderByNumber(ctx.supabase, { businessId: ctx.businessId, customerId, orderNumber: params.order_number })
  if (!order) {
    throw new ActionError('ORDER_NOT_FOUND', 'That order could not be found.')
  }
  if (order.status === 'completed') {
    throw new ActionError('INVALID_ORDER_STATE', 'Completed orders cannot be cancelled.')
  }
  if (order.status === 'cancelled') {
    throw new ActionError('INVALID_ORDER_STATE', 'That order is already cancelled.')
  }
  if (!CANCELLABLE_STATUSES.includes(order.status)) {
    throw new ActionError('INVALID_ORDER_STATE', `Orders in "${order.status}" state cannot be cancelled.`)
  }

  const cancel = await rpcSetOrderStatus(ctx.supabase, { businessId: ctx.businessId, orderId: order.id, status: 'cancelled' })
  if (!cancel.ok) throw actionErrorFromRpcFailure(cancel)

  return {
    auditRecordId: order.id,
    result: {
      orderNumber: order.orderNumber,
      from: cancel.from ?? order.status,
      to: 'cancelled',
      wasPaid: order.paymentStatus === 'paid',
    },
  }
}

async function executeUpdateOrder(ctx: ActionContext, row: ActionRequestRowLike): Promise<ActionExecuteOutcome> {
  const params = assertValidParameters('UPDATE_ORDER', row.parameters) as UpdateOrderParameters
  const customerId = ctx.customerId
  if (!customerId) {
    throw new ActionError('CUSTOMER_NOT_VERIFIED', 'A verified customer identity is required to update an order.')
  }

  const order = await resolveOrderByNumber(ctx.supabase, { businessId: ctx.businessId, customerId, orderNumber: params.order_number })
  if (!order) {
    throw new ActionError('ORDER_NOT_FOUND', 'That order could not be found.')
  }
  if (order.status === 'cancelled' || order.status === 'completed') {
    throw new ActionError('INVALID_ORDER_STATE', `Notes cannot be changed on a ${order.status} order.`)
  }

  const update = await rpcSetOrderNotes(ctx.supabase, { businessId: ctx.businessId, orderId: order.id, notes: params.notes })
  if (!update.ok) throw actionErrorFromRpcFailure(update)

  return {
    auditRecordId: order.id,
    result: { orderNumber: order.orderNumber, notes: params.notes },
  }
}

export const actionExecutors: Record<ActionName, (ctx: ActionContext, row: ActionRequestRowLike) => Promise<ActionExecuteOutcome>> = {
  CREATE_ORDER: executeCreateOrder,
  CANCEL_ORDER: executeCancelOrder,
  UPDATE_ORDER: executeUpdateOrder,
}

export { actionErrorFromRpcFailure }

/** Re-export for the summary builders (used at proposal time). */
export function actionResultSummary(_action: ActionName, result: ActionResult): string {
  if ('orderNumber' in result) return String(result.orderNumber)
  return ''
}
