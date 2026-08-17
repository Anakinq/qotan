import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { resolvePeriod } from '@/lib/analytics/period'
import { buildAnalyticsSnapshot } from '@/lib/analytics/service'
import { analyticsQuerySchema } from '@/lib/validation/schemas'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ businessId: string }>
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const { businessId } = await context.params
    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const isManager = auth.role === 'owner' || auth.role === 'admin'

    const { searchParams } = new URL(request.url)
    const queryResult = analyticsQuerySchema.safeParse({
      period: searchParams.get('period') ?? undefined,
      from: searchParams.get('from') ?? undefined,
      to: searchParams.get('to') ?? undefined,
    })

    if (!queryResult.success) {
      return NextResponse.json({ error: queryResult.error.issues[0].message }, { status: 400 })
    }

    const period = resolvePeriod(queryResult.data.period, queryResult.data.from, queryResult.data.to)

    const supabase = await createServerSupabaseClient()

    const [ordersRes, orderItemsRes, productsRes, variantsRes, inventoryRes, customersRes, campaignsRes, publicationsRes] =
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
      ])

    if (ordersRes.error) throw ordersRes.error
    if (orderItemsRes.error) throw orderItemsRes.error
    if (productsRes.error) throw productsRes.error
    if (variantsRes.error) throw variantsRes.error
    if (inventoryRes.error) throw inventoryRes.error
    if (customersRes.error) throw customersRes.error
    if (campaignsRes.error) throw campaignsRes.error
    if (publicationsRes.error) throw publicationsRes.error

    const profileRes = await supabase
      .from('business_profiles')
      .select('currency')
      .eq('business_id', businessId)
      .maybeSingle()

    const currency = profileRes.data?.currency ?? 'NGN'

    const inventoryData = (inventoryRes.data ?? []).map((row: Record<string, unknown>) => ({
      product_id: row.product_id as string,
      quantity: row.quantity as number,
      low_stock_threshold: row.low_stock_threshold as number,
      product: Array.isArray(row.product)
        ? ((row.product as Record<string, unknown>[])[0] as { name: string } | null) ?? null
        : (row.product as { name: string } | null),
    }))

    const snapshot = buildAnalyticsSnapshot({
      orders: ordersRes.data ?? [],
      orderItems: orderItemsRes.data ?? [],
      products: productsRes.data ?? [],
      variants: variantsRes.data ?? [],
      inventory: inventoryData,
      customers: customersRes.data ?? [],
      campaigns: campaignsRes.data ?? [],
      publications: publicationsRes.data ?? [],
      period,
      currency,
      isManager,
    })

    return NextResponse.json({ ok: true, data: snapshot })
  } catch (err) {
    logger.error('Analytics snapshot error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch analytics' }, { status: 500 })
  }
}
