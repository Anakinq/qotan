import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { resolvePeriod } from '@/lib/analytics/period'
import { buildAnalyticsSnapshot } from '@/lib/analytics/service'
import { advisorTurn } from '@/lib/analytics/advisor'
import { advisorMessageSchema } from '@/lib/validation/schemas'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ businessId: string }>
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const { businessId } = await context.params
    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const isManager = auth.role === 'owner' || auth.role === 'admin'

    const body = await request.json()
    const bodyResult = advisorMessageSchema.safeParse(body)

    if (!bodyResult.success) {
      return NextResponse.json({ error: bodyResult.error.issues[0].message }, { status: 400 })
    }

    const { message, history } = bodyResult.data

    const supabase = await createServerSupabaseClient()
    const period = resolvePeriod('30d')

    const [ordersRes, orderItemsRes, productsRes, variantsRes, inventoryRes, customersRes, campaignsRes, publicationsRes, profileRes] =
      await Promise.all([
        supabase
          .from('orders')
          .select('id, status, total, currency, created_at, customer_id')
          .eq('business_id', businessId)
          .gte('created_at', period.from)
          .lte('created_at', period.to + 'T23:59:59.999Z'),
        supabase
          .from('order_items')
          .select('order_id, product_id, product_name, unit_price, quantity, subtotal')
          .eq('business_id', businessId),
        supabase
          .from('products')
          .select('id, name, price, cost_price')
          .eq('business_id', businessId),
        supabase
          .from('product_variants')
          .select('id, product_id, price, cost_price')
          .eq('business_id', businessId),
        supabase
          .from('inventory')
          .select('product_id, quantity, low_stock_threshold, product:products(name)')
          .eq('business_id', businessId),
        supabase
          .from('customers')
          .select('id, name, created_at')
          .eq('business_id', businessId),
        supabase
          .from('marketing_campaigns')
          .select('id, name, status')
          .eq('business_id', businessId),
        supabase
          .from('marketing_publications')
          .select('id, campaign_id, channel, status')
          .eq('business_id', businessId),
        supabase
          .from('business_profiles')
          .select('currency')
          .eq('business_id', businessId)
          .maybeSingle(),
      ])

    if (ordersRes.error) throw ordersRes.error

    const currency = profileRes.data?.currency ?? 'NGN'

    const snapshot = buildAnalyticsSnapshot({
      orders: ordersRes.data ?? [],
      orderItems: orderItemsRes.data ?? [],
      products: productsRes.data ?? [],
      variants: variantsRes.data ?? [],
        inventory: (inventoryRes.data ?? []).map((row: Record<string, unknown>) => ({
          product_id: row.product_id as string,
          quantity: row.quantity as number,
          low_stock_threshold: row.low_stock_threshold as number,
          product: Array.isArray(row.product)
            ? ((row.product as Record<string, unknown>[])[0] as { name: string } | null) ?? null
            : (row.product as { name: string } | null),
        })),
      customers: customersRes.data ?? [],
      campaigns: campaignsRes.data ?? [],
      publications: publicationsRes.data ?? [],
      period,
      currency,
      isManager,
    })

    const result = await advisorTurn(snapshot, history ?? [], message)

    return NextResponse.json({
      ok: true,
      data: {
        response: result.response,
        citations: result.citations,
      },
    })
  } catch (err) {
    logger.error('Analytics advisor error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to process advisor request' }, { status: 500 })
  }
}
