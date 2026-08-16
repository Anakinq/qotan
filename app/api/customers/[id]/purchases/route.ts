import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ id: string }>
}

/**
 * GET /api/customers/[id]/purchases — the customer's order history with line
 * items, newest first. Member-readable.
 */
export async function GET(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params
    const businessId = new URL(request.url).searchParams.get('businessId')
    const url = new URL(request.url)

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const page = Math.max(1, Number(url.searchParams.get('page') ?? 1) || 1)
    const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize') ?? 25) || 25))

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

    const countQuery = supabase
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', businessId)
      .eq('customer_id', id)

    const { count, error: countError } = await countQuery

    if (countError) {
      logger.error('Customer orders count failed', { businessId, customerId: id, error: countError.message })
      return NextResponse.json({ error: 'Unable to fetch customer purchases' }, { status: 500 })
    }

    const offset = (page - 1) * pageSize
    const { data: orders, error } = await supabase
      .from('orders')
      .select(
        'id, order_number, status, payment_status, subtotal, discount, total, currency, notes, created_at, updated_at, items:order_items(product_id, product_name, unit_price, quantity, subtotal)',
      )
      .eq('business_id', businessId)
      .eq('customer_id', id)
      .order('created_at', { ascending: false })
      .range(offset, offset + pageSize - 1)

    if (error) {
      logger.error('Customer purchases fetch failed', { businessId, customerId: id, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch customer purchases' }, { status: 500 })
    }

    return NextResponse.json({
      ok: true,
      data: orders ?? [],
      total: count ?? 0,
      page,
      pageSize,
    })
  } catch (err) {
    logger.error('Get customer purchases error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch customer purchases' }, { status: 500 })
  }
}
