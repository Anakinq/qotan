import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { computeCustomerIntelligence, type OrderInput } from '@/lib/customers/intelligence'
import { normalizeCoOccurrences } from '@/lib/sales/relationships'
import { buildCustomerRecommendations } from '@/lib/sales/recommendations'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ id: string }>
}

interface CatalogRow {
  id: string
  name: string
  price: number
  status: string
  availability: string
}

/**
 * GET /api/customers/[id]/recommendations — frequently-bought and cross-sell
 * evidence for a customer, built from their order history and co-occurrence
 * data. Member-readable; no cost/margin data is returned.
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
      .select('id, name')
      .eq('id', id)
      .eq('business_id', businessId)
      .maybeSingle()

    if (!customer) {
      return NextResponse.json({ error: 'Customer not found' }, { status: 404 })
    }

    const [ordersResult, catalogResult] = await Promise.all([
      supabase
        .from('orders')
        .select('id, status, total, currency, created_at, items:order_items(product_id, product_name, quantity)')
        .eq('business_id', businessId)
        .eq('customer_id', id)
        .limit(200),
      supabase
        .from('products')
        .select('id, name, price, status, availability')
        .eq('business_id', businessId)
        .eq('status', 'active')
        .eq('availability', 'available'),
    ])

    if (ordersResult.error || catalogResult.error) {
      logger.error('Customer recommendation data fetch failed', {
        businessId,
        customerId: id,
        error: ordersResult.error?.message ?? catalogResult.error?.message,
      })
      return NextResponse.json({ error: 'Unable to fetch customer recommendations' }, { status: 500 })
    }

    const normalized: OrderInput[] = ((ordersResult.data ?? []) as Array<Record<string, unknown>>).map((row) => {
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
    if (metrics.orderCount === 0) {
      return NextResponse.json({ ok: true, data: [] })
    }

    const catalog = ((catalogResult.data ?? []) as unknown as CatalogRow[]).map((row) => ({
      id: row.id,
      name: row.name,
      price: Number(row.price ?? 0),
      status: row.status,
      availability: row.availability,
    }))

    let coOccurrences: ReturnType<typeof normalizeCoOccurrences> = []
    const topPurchasedId = metrics.preferredProducts[0]?.productId ?? null
    if (topPurchasedId) {
      const { data, error } = await supabase.rpc('get_product_relationships', {
        p_business_id: businessId,
        p_product_id: topPurchasedId,
        p_limit: 10,
      })
      if (!error) {
        const rpcResult = (data ?? null) as { ok?: boolean; data?: unknown } | null
        if (rpcResult && rpcResult.ok === true) {
          coOccurrences = normalizeCoOccurrences(rpcResult.data as Array<Record<string, unknown>>)
        }
      }
    }

    const currency = String(ordersResult.data?.[0]?.currency ?? 'NGN')
    const recommendations = buildCustomerRecommendations({
      customerName: customer.name,
      metrics: { preferredProducts: metrics.preferredProducts },
      catalog,
      coOccurrences,
      currency,
      limit: 8,
    })

    return NextResponse.json({ ok: true, data: recommendations })
  } catch (err) {
    logger.error('Get customer recommendations error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch customer recommendations' }, { status: 500 })
  }
}
