import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { computeCustomerIntelligence, type OrderInput } from '@/lib/customers/intelligence'
import { segmentCustomer } from '@/lib/customers/segmentation'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ id: string }>
}

/**
 * GET /api/customers/[id]/intelligence — deterministic customer metrics and
 * segmentation derived from non-cancelled order history. Member-readable;
 * canonical order rows are never mutated.
 */
export async function GET(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()

    const { data: customer } = await supabase
      .from('customers')
      .select('id, name, status')
      .eq('id', id)
      .eq('business_id', businessId)
      .maybeSingle()

    if (!customer) {
      return NextResponse.json({ error: 'Customer not found' }, { status: 404 })
    }

    const { data: orders, error } = await supabase
      .from('orders')
      .select('id, status, total, currency, created_at, items:order_items(product_id, product_name, quantity)')
      .eq('business_id', businessId)
      .eq('customer_id', id)
      .limit(200)

    if (error) {
      logger.error('Customer orders fetch failed', { businessId, customerId: id, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch customer orders' }, { status: 500 })
    }

    const normalized: OrderInput[] = ((orders ?? []) as Array<Record<string, unknown>>).map((row) => {
      const rawItems = Array.isArray(row.items) ? (row.items as Array<Record<string, unknown>>) : []
      return {
        id: String(row.id ?? ''),
        status: String(row.status ?? ''),
        total: Number(row.total ?? 0),
        currency: String(row.currency ?? 'NGN'),
        created_at: String(row.created_at ?? ''),
        items: rawItems.map((item) => ({
          product_id: typeof item.product_id === 'string' ? item.product_id : null,
          product_name: String(item.product_name ?? ''),
          quantity: Number(item.quantity ?? 0),
        })),
      }
    })

    const metrics = computeCustomerIntelligence(id, normalized)
    const segmentation = segmentCustomer(metrics)

    return NextResponse.json({ ok: true, data: { metrics, segments: segmentation.segments, primary: segmentation.primary } })
  } catch (err) {
    logger.error('Get customer intelligence error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch customer intelligence' }, { status: 500 })
  }
}
