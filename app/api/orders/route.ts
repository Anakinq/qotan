import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { orderCreateSchema, orderListQuerySchema } from '@/lib/validation/schemas'
import { rpcCreateOrder, rpcErrorToHttp } from '@/lib/business/rpc'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

export async function GET(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const query = orderListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))

    if (!query.success) {
      return NextResponse.json({ error: 'Invalid query parameters', details: query.error.flatten() }, { status: 400 })
    }

    const { search, status, paymentStatus, sort, page, pageSize } = query.data

    const supabase = await createServerSupabaseClient()

    const base = supabase
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', businessId)

    if (status) base.eq('status', status)
    if (paymentStatus) base.eq('payment_status', paymentStatus)
    if (search) base.or(`order_number.ilike.%${search}%,customers.name.ilike.%${search}%`)

    const { count, error: countError } = await base

    if (countError) {
      logger.error('Order count failed', { businessId, error: countError.message })
      return NextResponse.json({ error: 'Unable to fetch orders' }, { status: 500 })
    }

    let dataQuery = supabase
      .from('orders')
      .select(
        'id, order_number, status, payment_status, subtotal, discount, total, currency, notes, created_at, updated_at, customers:customer_id(name, phone, email)',
      )
      .eq('business_id', businessId)

    if (status) dataQuery = dataQuery.eq('status', status)
    if (paymentStatus) dataQuery = dataQuery.eq('payment_status', paymentStatus)
    if (search) dataQuery = dataQuery.or(`order_number.ilike.%${search}%,customers.name.ilike.%${search}%`)

    if (sort === 'oldest') {
      dataQuery = dataQuery.order('created_at', { ascending: true })
    } else {
      dataQuery = dataQuery.order('created_at', { ascending: false })
    }

    const offset = (page - 1) * pageSize
    const { data, error } = await dataQuery.range(offset, offset + pageSize - 1)

    if (error) {
      logger.error('Order list failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch orders' }, { status: 500 })
    }

    const orders = (data ?? []).map((order: any) => ({
      ...order,
      customer: order.customers ?? null,
    }))

    return NextResponse.json({ ok: true, data: orders, total: count ?? 0, page, pageSize })
  } catch (err) {
    logger.error('Get orders error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch orders' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const parsed = orderCreateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid order payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()

    const result = await rpcCreateOrder(supabase, {
      businessId,
      customerId: parsed.data.customerId,
      items: parsed.data.items,
      discount: parsed.data.discount,
      notes: parsed.data.notes ?? null,
      currency: parsed.data.currency,
    })

    if (!result.ok) {
      const http = rpcErrorToHttp(result)
      return NextResponse.json({ error: http.error, details: result }, { status: http.status })
    }

    const { data: order, error } = await supabase
      .from('orders')
      .select(
        'id, order_number, status, payment_status, subtotal, discount, total, currency, notes, created_at, updated_at, customers:customer_id(name, phone, email), order_items:order_items(id, product_name, unit_price, quantity, subtotal)',
      )
      .eq('id', result.order_id)
      .single()

    if (error || !order) {
      logger.error('Order creation returned but fetch failed', { businessId, orderId: result.order_id, error: error?.message })
      return NextResponse.json({ error: 'Unable to fetch created order' }, { status: 500 })
    }

    const row = order as unknown as {
      id: string
      order_number: string
      status: string
      payment_status: string
      subtotal: number
      discount: number
      total: number
      currency: string
      notes: string | null
      created_at: string
      updated_at: string
      customers: { name: string; phone: string | null; email: string | null } | null
      order_items: { id: string; product_name: string; unit_price: number; quantity: number; subtotal: number }[] | null
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'orders.created',
        tableName: 'orders',
        recordId: row.id,
        newData: { order_number: row.order_number, total: row.total, item_count: parsed.data.items.length },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json(
      {
        ok: true,
        message: 'Order created',
        data: {
          ...row,
          customer: row.customers ?? null,
          items: row.order_items ?? [],
        },
      },
      { status: 201 },
    )
  } catch (err) {
    logger.error('Create order error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to create order' }, { status: 500 })
  }
}
