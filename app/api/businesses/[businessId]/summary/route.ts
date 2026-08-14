import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ businessId: string }>
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { businessId } = await context.params
    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()

    async function count(table: string, filters: { column: string; value: unknown }[]) {
      let q = supabase.from(table).select('id', { count: 'exact', head: true })
      for (const f of filters) {
        q = q.eq(f.column, f.value)
      }
      const { count, error } = await q
      if (error) throw error
      return count ?? 0
    }

    const [productCount, activeProductCount, customerCount, pendingOrderCount, completedOrderCount] = await Promise.all([
      count('products', [{ column: 'business_id', value: businessId }]),
      count('products', [
        { column: 'business_id', value: businessId },
        { column: 'status', value: 'active' },
      ]),
      count('customers', [
        { column: 'business_id', value: businessId },
        { column: 'status', value: 'active' },
      ]),
      count('orders', [
        { column: 'business_id', value: businessId },
        { column: 'status', value: 'pending' },
      ]),
      count('orders', [
        { column: 'business_id', value: businessId },
        { column: 'status', value: 'completed' },
      ]),
    ])

    let lowStockCount = 0
    {
      const { data, error } = await supabase
        .from('inventory')
        .select('quantity, low_stock_threshold')
        .eq('business_id', businessId)
      if (error) throw error
      lowStockCount = (data ?? []).filter((row) => row.quantity > 0 && row.quantity <= row.low_stock_threshold).length
    }

    const { data: recentOrders, error: recentError } = await supabase
      .from('orders')
      .select(
        'id, order_number, status, payment_status, total, currency, created_at, customers:customer_id(name), order_items:order_items(product_name, unit_price, quantity, subtotal)',
      )
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })
      .limit(5)

    if (recentError) throw recentError

    return NextResponse.json({
      ok: true,
      data: {
        productCount,
        activeProductCount,
        lowStockCount,
        customerCount,
        pendingOrderCount,
        completedOrderCount,
        recentOrders: (recentOrders ?? []).map((order: any) => ({
          ...order,
          customer: order.customers ?? null,
          items: order.order_items ?? [],
        })),
      },
    })
  } catch (err) {
    logger.error('Get business summary error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch business summary' }, { status: 500 })
  }
}
