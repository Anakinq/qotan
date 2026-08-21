import type { SupabaseClient } from '@supabase/supabase-js'

import type { InventoryMovementType, OrderStatus, PaymentStatus } from '@/lib/types/database'
import { dispatchAutomationEvent } from '@/lib/automation/dispatch-hook'

/**
 * Typed wrappers around the database SECURITY DEFINER RPCs that own the
 * business-critical mutations (see supabase/migrations/004_business_core.sql).
 * Each returns a structured result object; routes map `error` codes to HTTP
 * responses via `rpcErrorToHttp`.
 */

export interface RpcOk {
  ok: true
}

export interface RpcFailure {
  ok: false
  error: string
  [key: string]: unknown
}

export interface InventoryAdjustSuccess extends RpcOk {
  quantity: number
  status: string
  movement_id: string
}

export type InventoryAdjustResult = InventoryAdjustSuccess | RpcFailure

export interface OrderCreateSuccess extends RpcOk {
  order_id: string
  order_number: string
  subtotal: number
  discount: number
  total: number
}

export type OrderCreateResult = OrderCreateSuccess | RpcFailure

export interface OrderStatusSuccess extends RpcOk {
  order_id: string
  status?: string
  payment_status?: string
  from?: string
  to?: string
  unchanged?: boolean
}

export type OrderStatusResult = OrderStatusSuccess | RpcFailure

type Supabase = SupabaseClient

export async function rpcAdjustInventory(
  supabase: Supabase,
  input: { businessId: string; productId: string; delta: number; movementType: InventoryMovementType; reason?: string | null },
): Promise<InventoryAdjustResult> {
  const { data, error } = await supabase.rpc('adjust_inventory', {
    p_business_id: input.businessId,
    p_product_id: input.productId,
    p_delta: input.delta,
    p_type: input.movementType,
    p_reason: input.reason ?? null,
  })
  if (error) throw error
  return (data ?? { ok: false, error: 'unknown_rpc_error' }) as InventoryAdjustResult
}

export async function rpcCreateOrder(
  supabase: Supabase,
  input: {
    businessId: string
    customerId: string
    items: { productId: string; quantity: number }[]
    discount?: number
    notes?: string | null
    currency?: string
  },
): Promise<OrderCreateResult> {
  const { data, error } = await supabase.rpc('create_order', {
    p_business_id: input.businessId,
    p_customer_id: input.customerId,
    p_items: input.items.map((item) => ({ product_id: item.productId, quantity: item.quantity })),
    p_discount: input.discount ?? 0,
    p_notes: input.notes ?? null,
    p_currency: input.currency ?? 'NGN',
  })
  if (error) throw error
  return (data ?? { ok: false, error: 'unknown_rpc_error' }) as OrderCreateResult
}

export interface ThresholdSuccess extends RpcOk {
  low_stock_threshold: number
  status: string
}

export type ThresholdResult = ThresholdSuccess | RpcFailure

export async function rpcSetInventoryThreshold(
  supabase: Supabase,
  input: { businessId: string; productId: string; threshold: number },
): Promise<ThresholdResult> {
  const { data, error } = await supabase.rpc('set_inventory_threshold', {
    p_business_id: input.businessId,
    p_product_id: input.productId,
    p_threshold: input.threshold,
  })
  if (error) throw error
  return (data ?? { ok: false, error: 'unknown_rpc_error' }) as ThresholdResult
}

export async function rpcSetOrderStatus(
  supabase: Supabase,
  input: { businessId: string; orderId: string; status: OrderStatus; notes?: string | null },
): Promise<OrderStatusResult> {
  const { data, error } = await supabase.rpc('set_order_status', {
    p_business_id: input.businessId,
    p_order_id: input.orderId,
    p_new_status: input.status,
    p_notes: input.notes ?? null,
  })
  if (error) throw error
  const result = (data ?? { ok: false, error: 'unknown_rpc_error' }) as OrderStatusResult

  // Automation dispatch: order.completed / order.cancelled
  if (result.ok) {
    if (input.status === 'completed') {
      dispatchAutomationEvent({
        supabase,
        businessId: input.businessId,
        triggerType: 'order.completed',
        entityId: input.orderId,
        entityType: 'order',
        context: { from: result.from, to: result.to },
      })
    } else if (input.status === 'cancelled') {
      dispatchAutomationEvent({
        supabase,
        businessId: input.businessId,
        triggerType: 'order.cancelled',
        entityId: input.orderId,
        entityType: 'order',
        context: { from: result.from, to: result.to },
      })
    }
  }

  return result
}

export async function rpcSetPaymentStatus(
  supabase: Supabase,
  input: { businessId: string; orderId: string; paymentStatus: PaymentStatus },
): Promise<OrderStatusResult> {
  const { data, error } = await supabase.rpc('set_payment_status', {
    p_business_id: input.businessId,
    p_order_id: input.orderId,
    p_new_status: input.paymentStatus,
  })
  if (error) throw error
  const result = (data ?? { ok: false, error: 'unknown_rpc_error' }) as OrderStatusResult

  // Automation dispatch: payment.succeeded / payment.failed
  if (result.ok) {
    if (input.paymentStatus === 'paid') {
      dispatchAutomationEvent({
        supabase,
        businessId: input.businessId,
        triggerType: 'payment.succeeded',
        entityId: input.orderId,
        entityType: 'order',
        context: { from: result.from, to: result.to, paymentStatus: input.paymentStatus },
      })
    } else if (input.paymentStatus === 'failed') {
      dispatchAutomationEvent({
        supabase,
        businessId: input.businessId,
        triggerType: 'payment.failed',
        entityId: input.orderId,
        entityType: 'order',
        context: { from: result.from, to: result.to, paymentStatus: input.paymentStatus },
      })
    }
  }

  return result
}

export async function rpcSetOrderNotes(
  supabase: Supabase,
  input: { businessId: string; orderId: string; notes: string },
): Promise<OrderStatusResult> {
  const { data, error } = await supabase.rpc('set_order_notes', {
    p_business_id: input.businessId,
    p_order_id: input.orderId,
    p_notes: input.notes,
  })
  if (error) throw error
  return (data ?? { ok: false, error: 'unknown_rpc_error' }) as OrderStatusResult
}

export function rpcErrorToHttp(result: RpcFailure): { status: number; error: string } {
  switch (result.error) {
    case 'forbidden':
      return { status: 403, error: 'You do not have access to this business' }
    case 'product_not_found':
      return { status: 404, error: 'Product not found' }
    case 'customer_not_found':
      return { status: 404, error: 'Customer not found' }
    case 'order_not_found':
      return { status: 404, error: 'Order not found' }
    case 'insufficient_stock':
      return {
        status: 409,
        error: `Insufficient stock${result.product ? ` for ${String(result.product)}` : ''} (${String(result.available ?? 0)} available)`,
      }
    case 'product_unavailable':
      return { status: 409, error: `Product is not available for ordering: ${String(result.product ?? 'unknown')}` }
    case 'items_required':
    case 'invalid_item':
    case 'customer_required':
    case 'invalid_status':
    case 'invalid_movement_type':
    case 'invalid_threshold':
      return { status: 400, error: 'Invalid request payload' }
    case 'invalid_transition':
      return { status: 409, error: `Cannot move order from ${String(result.from)} to ${String(result.to)}` }
    case 'invalid_payment_transition':
      return { status: 409, error: `Cannot move payment from ${String(result.from)} to ${String(result.to)}` }
    case 'discount_exceeds_subtotal':
      return { status: 400, error: 'Discount cannot exceed the subtotal' }
    case 'invalid_discount':
      return { status: 400, error: 'Invalid discount value' }
    default:
      return { status: 500, error: 'Unable to complete the operation' }
  }
}
