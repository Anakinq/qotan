import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { orderUpdateSchema } from '@/lib/validation/schemas'
import { rpcSetOrderStatus, rpcSetPaymentStatus, rpcSetOrderNotes, rpcErrorToHttp } from '@/lib/business/rpc'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ id: string }>
}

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

    const { data: order, error } = await supabase
      .from('orders')
      .select(
        'id, order_number, status, payment_status, subtotal, discount, total, currency, notes, created_at, updated_at, customers:customer_id(name, phone, email), order_items:order_items(id, product_name, unit_price, quantity, subtotal)',
      )
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (error || !order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 })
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

    const { data: payments, error: paymentsError } = await supabase
      .from('payments')
      .select('id, amount, currency, status, provider, provider_reference, paid_at, created_at')
      .eq('order_id', id)
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })

    if (paymentsError) {
      logger.error('Order payments fetch failed', { businessId, orderId: id, error: paymentsError.message })
      return NextResponse.json({ error: 'Unable to fetch order payments' }, { status: 500 })
    }

    return NextResponse.json({
      ok: true,
      data: {
        ...row,
        customer: row.customers ?? null,
        items: row.order_items ?? [],
        payments: payments ?? [],
      },
    })
  } catch (err) {
    logger.error('Get order error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch order' }, { status: 500 })
  }
}

/**
 * PATCH /api/orders/[id]
 * Body: { status?, paymentStatus?, notes? } — status/payment transitions go
 * through the database RPCs which enforce the lifecycle and stock rules.
 */
export async function PATCH(request: Request, context: RouteContext) {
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

    const body = await request.json()
    const parsed = orderUpdateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid order payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()

    let result
    if (parsed.data.status !== undefined) {
      result = await rpcSetOrderStatus(supabase, {
        businessId,
        orderId: id,
        status: parsed.data.status,
        notes: parsed.data.notes ?? null,
      })
    } else if (parsed.data.paymentStatus !== undefined) {
      result = await rpcSetPaymentStatus(supabase, {
        businessId,
        orderId: id,
        paymentStatus: parsed.data.paymentStatus,
      })
    } else {
      result = await rpcSetOrderNotes(supabase, { businessId, orderId: id, notes: parsed.data.notes ?? '' })
    }

    if (!result.ok) {
      const http = rpcErrorToHttp(result)
      return NextResponse.json({ error: http.error, details: result }, { status: http.status })
    }

    const { data: order, error } = await supabase
      .from('orders')
      .select(
        'id, order_number, status, payment_status, subtotal, discount, total, currency, notes, created_at, updated_at, customers:customer_id(name, phone, email)',
      )
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (error || !order) {
      logger.error('Order update fetch failed', { businessId, orderId: id, error: error?.message })
      return NextResponse.json({ error: 'Unable to fetch updated order' }, { status: 500 })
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
    }

    if (parsed.data.status !== undefined) {
      await writeAuditLog(
        {
          userId: auth.userId,
          businessId,
          action: 'orders.status_changed',
          tableName: 'orders',
          recordId: id,
          oldData: { from: result.from ?? undefined },
          newData: { status: row.status, order_number: row.order_number },
        },
        auditContextFromRequest(request),
      )
    }

    if (parsed.data.paymentStatus !== undefined) {
      await writeAuditLog(
        {
          userId: auth.userId,
          businessId,
          action: 'orders.payment_status_changed',
          tableName: 'orders',
          recordId: id,
          oldData: { from: result.from ?? undefined },
          newData: { payment_status: row.payment_status, order_number: row.order_number },
        },
        auditContextFromRequest(request),
      )
    }

    return NextResponse.json({ ok: true, message: 'Order updated', data: { ...row, customer: row.customers ?? null } })
  } catch (err) {
    logger.error('Update order error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update order' }, { status: 500 })
  }
}
