import { NextResponse } from 'next/server'

import { createServerSupabaseClient, createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { customerUpdateSchema } from '@/lib/validation/schemas'
import { normalizeCustomerIdentity, duplicateCustomerFilter } from '@/lib/business/customers'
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

    const { data: customer, error } = await supabase
      .from('customers')
      .select('id, name, phone, email, address, notes, status, created_at, updated_at')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (error || !customer) {
      return NextResponse.json({ error: 'Customer not found' }, { status: 404 })
    }

    const { data: orders, error: ordersError } = await supabase
      .from('orders')
      .select('id, order_number, status, payment_status, total, currency, created_at')
      .eq('customer_id', id)
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })
      .limit(20)

    if (ordersError) {
      logger.error('Customer orders fetch failed', { businessId, customerId: id, error: ordersError.message })
      return NextResponse.json({ error: 'Unable to fetch customer orders' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: { ...customer, orders: orders ?? [] } })
  } catch (err) {
    logger.error('Get customer error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch customer' }, { status: 500 })
  }
}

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
    const parsed = customerUpdateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid customer payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const admin = createAdminSupabaseClient()
    const supabase = await createServerSupabaseClient()

    const { data: before } = await admin
      .from('customers')
      .select('id, name, phone, email, status')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (!before) {
      return NextResponse.json({ error: 'Customer not found' }, { status: 404 })
    }

    const identity = normalizeCustomerIdentity({
      name: parsed.data.name ?? before.name,
      phone: parsed.data.phone === undefined ? before.phone ?? undefined : parsed.data.phone ?? undefined,
      email: parsed.data.email === undefined ? before.email ?? undefined : parsed.data.email ?? undefined,
    })

    const match = duplicateCustomerFilter(businessId, identity)

    if (match) {
      let existing: { id: string } | null = null

      if (match.phone) {
        const { data: byPhone } = await supabase
          .from('customers')
          .select('id')
          .eq('business_id', businessId)
          .eq('phone', match.phone)
          .neq('id', id)
          .maybeSingle()
        if (byPhone) existing = byPhone
      }

      if (!existing && match.email) {
        const { data: byEmail } = await supabase
          .from('customers')
          .select('id')
          .eq('business_id', businessId)
          .eq('email', match.email)
          .neq('id', id)
          .maybeSingle()
        if (byEmail) existing = byEmail
      }

      if (existing) {
        return NextResponse.json({ error: 'Another customer already uses this phone or email' }, { status: 409 })
      }
    }

    const updates: Record<string, unknown> = {}
    if (parsed.data.name !== undefined) updates.name = parsed.data.name
    if (parsed.data.phone !== undefined) updates.phone = parsed.data.phone ? normalizeCustomerIdentity({ name: 'x', phone: parsed.data.phone }).phone ?? null : null
    if (parsed.data.email !== undefined) updates.email = parsed.data.email ? normalizeCustomerIdentity({ name: 'x', email: parsed.data.email }).email ?? null : null
    if (parsed.data.address !== undefined) updates.address = parsed.data.address
    if (parsed.data.notes !== undefined) updates.notes = parsed.data.notes
    if (parsed.data.status !== undefined) updates.status = parsed.data.status

    const { data: customer, error } = await supabase
      .from('customers')
      .update(updates)
      .eq('id', id)
      .eq('business_id', businessId)
      .select('id, name, phone, email, address, notes, status, created_at, updated_at')
      .single()

    if (error) {
      logger.error('Customer update failed', { businessId, customerId: id, error: error.message })
      return NextResponse.json({ error: 'Unable to update customer' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'customers.updated',
        tableName: 'customers',
        recordId: id,
        oldData: { name: before.name, phone: before.phone, email: before.email },
        newData: { name: customer.name, phone: customer.phone, email: customer.email, status: customer.status },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Customer updated', data: customer })
  } catch (err) {
    logger.error('Update customer error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update customer' }, { status: 500 })
  }
}

/**
 * DELETE /api/customers/[id] — deactivates the customer. Order history stays
 * intact because orders keep their customer_id reference.
 */
export async function DELETE(request: Request, context: RouteContext) {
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

    const admin = createAdminSupabaseClient()
    const supabase = await createServerSupabaseClient()

    const { data: before } = await admin
      .from('customers')
      .select('id, name, status')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (!before) {
      return NextResponse.json({ error: 'Customer not found' }, { status: 404 })
    }

    const { data: customer, error } = await supabase
      .from('customers')
      .update({ status: 'inactive' })
      .eq('id', id)
      .eq('business_id', businessId)
      .select('id, name, status')
      .single()

    if (error || !customer) {
      logger.error('Customer deactivation failed', { businessId, customerId: id, error: error?.message })
      return NextResponse.json({ error: 'Unable to deactivate customer' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'customers.deactivated',
        tableName: 'customers',
        recordId: id,
        oldData: { name: before.name, status: before.status },
        newData: { name: customer.name, status: customer.status },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Customer deactivated', data: customer })
  } catch (err) {
    logger.error('Deactivate customer error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to deactivate customer' }, { status: 500 })
  }
}
