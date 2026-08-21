/**
 * Marketing audience resolution (Phase 7).
 *
 * Resolves a TargetSegment into a list of customer IDs by reusing the Phase 6
 * segmentation logic. The 'all' segment returns every customer for the business.
 *
 * This module never queries product data or exposes cost/margin information.
 */

import { logger } from '@/lib/logger'

import type { TargetSegment } from './types'
import { segmentCustomer, type CustomerSegment } from '@/lib/customers/segmentation'
import { computeCustomerIntelligence, type OrderInput } from '@/lib/customers/intelligence'

// ---------------------------------------------------------------------------
// Audience resolution
// ---------------------------------------------------------------------------

/**
 * Map marketing TargetSegment to Phase 6 CustomerSegment(s).
 * 'all' is handled separately — it returns every customer.
 */
const SEGMENT_MAP: Record<string, CustomerSegment[]> = {
  new: ['new'],
  active: ['active'],
  inactive: ['inactive'],
  high_value: ['high_value'],
  frequent: ['frequent'],
  at_risk: ['at_risk'],
}

/**
 * Resolve a target segment into a list of customer IDs for the given business.
 *
 * - 'all': every customer in the business
 * - Named segment: customers whose primary segment matches
 *
 * Returns customer IDs (strings). The caller decides what to do with them
 * (e.g., fetch channel identities for publication).
 */
export async function resolveAudience(
  supabase: any,
  businessId: string,
  targetSegment: TargetSegment | null,
): Promise<string[]> {
  // 'all' or null — return every customer
  if (!targetSegment || targetSegment === 'all') {
    return resolveAllCustomers(supabase, businessId)
  }

  return resolveSegmentedCustomers(supabase, businessId, targetSegment)
}

// ---------------------------------------------------------------------------
// Internal resolution
// ---------------------------------------------------------------------------

/**
 * Fetch all customer IDs for a business.
 */
async function resolveAllCustomers(
  supabase: any,
  businessId: string,
): Promise<string[]> {
  const { data, error } = await supabase
    .from('customers')
    .select('id')
    .eq('business_id', businessId)

  if (error) {
    logger.error('Failed to resolve all customers', { businessId, error: error.message })
    return []
  }

  return (data ?? []).map((row: any) => row.id)
}

/**
 * Fetch customers, compute their segments, and return those matching the
 * target segment.
 */
async function resolveSegmentedCustomers(
  supabase: any,
  businessId: string,
  targetSegment: TargetSegment,
): Promise<string[]> {
  // 1. Fetch customers with their orders
  const { data: customers, error: customerError } = await supabase
    .from('customers')
    .select(`
      id,
      orders (
        id,
        status,
        total,
        currency,
        created_at,
        order_items (
          product_id,
          product_name,
          quantity
        )
      )
    `)
    .eq('business_id', businessId)

  if (customerError) {
    logger.error('Failed to fetch customers for segmentation', { businessId, error: customerError.message })
    return []
  }

  if (!customers || customers.length === 0) {
    return []
  }

  // 2. Compute segments for each customer
  const matchingIds: string[] = []
  const now = new Date()

  for (const customer of customers) {
    const orders: OrderInput[] = (customer.orders ?? []).map((order: any) => ({
      id: order.id,
      status: order.status,
      total: order.total,
      currency: order.currency,
      created_at: order.created_at,
      items: (order.order_items ?? []).map((item: any) => ({
        product_id: item.product_id,
        product_name: item.product_name,
        quantity: item.quantity,
      })),
    }))

    const metrics = computeCustomerIntelligence(customer.id, orders, now)
    const { primary } = segmentCustomer(metrics)

    // Match against the target segment
    const targetSegments = SEGMENT_MAP[targetSegment] ?? [targetSegment as CustomerSegment]
    if (primary && targetSegments.includes(primary)) {
      matchingIds.push(customer.id)
    }
  }

  return matchingIds
}

/**
 * Resolve audience with full customer details (for preview/display).
 */
export async function resolveAudiencePreview(
  supabase: any,
  businessId: string,
  targetSegment: TargetSegment | null,
  limit = 50,
): Promise<{ id: string; name: string | null; email: string | null }[]> {
  if (!targetSegment || targetSegment === 'all') {
    const { data, error } = await supabase
      .from('customers')
      .select('id, name, email')
      .eq('business_id', businessId)
      .limit(limit)

    if (error) return []
    return data ?? []
  }

  const customerIds = await resolveSegmentedCustomers(supabase, businessId, targetSegment)
  const sliced = customerIds.slice(0, limit)

  if (sliced.length === 0) return []

  const { data, error } = await supabase
    .from('customers')
    .select('id, name, email')
    .in('id', sliced)

  if (error) return []
  return data ?? []
}
