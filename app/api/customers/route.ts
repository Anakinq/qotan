import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { customerCreateSchema, customerListQuerySchema } from '@/lib/validation/schemas'
import { normalizeCustomerIdentity, duplicateCustomerFilter } from '@/lib/business/customers'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'
import { dispatchAutomationEvent } from '@/lib/automation/dispatch-hook'

function isUniqueViolation(error: { code?: string }) {
  return error.code === '23505'
}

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

    const query = customerListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))

    if (!query.success) {
      return NextResponse.json({ error: 'Invalid query parameters', details: query.error.flatten() }, { status: 400 })
    }

    const { search, status, page, pageSize } = query.data

    const supabase = await createServerSupabaseClient()

    const base = supabase.from('customers').select('id', { count: 'exact', head: true }).eq('business_id', businessId)
    if (status) base.eq('status', status)
    if (search) {
      base.or(`name.ilike.%${search}%,phone.ilike.%${search}%,email.ilike.%${search}%`)
    }
    const { count, error: countError } = await base

    if (countError) {
      logger.error('Customer count failed', { businessId, error: countError.message })
      return NextResponse.json({ error: 'Unable to fetch customers' }, { status: 500 })
    }

    let dataQuery = supabase
      .from('customers')
      .select('id, name, phone, email, address, notes, status, created_at, updated_at')
      .eq('business_id', businessId)

    if (status) dataQuery = dataQuery.eq('status', status)
    if (search) dataQuery = dataQuery.or(`name.ilike.%${search}%,phone.ilike.%${search}%,email.ilike.%${search}%`)

    const offset = (page - 1) * pageSize
    const { data, error } = await dataQuery.order('created_at', { ascending: false }).range(offset, offset + pageSize - 1)

    if (error) {
      logger.error('Customer list failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch customers' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: data ?? [], total: count ?? 0, page, pageSize })
  } catch (err) {
    logger.error('Get customers error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch customers' }, { status: 500 })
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
    const parsed = customerCreateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid customer payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const identity = normalizeCustomerIdentity({
      name: parsed.data.name,
      phone: parsed.data.phone,
      email: parsed.data.email,
    })

    const supabase = await createServerSupabaseClient()

    const match = duplicateCustomerFilter(businessId, identity)

    if (match) {
      let existing: { id: string; name: string } | null = null
      let matchedBy: 'phone' | 'email' | null = null

      if (match.phone) {
        const { data: byPhone } = await supabase
          .from('customers')
          .select('id, name')
          .eq('business_id', businessId)
          .eq('phone', match.phone)
          .maybeSingle()
        if (byPhone) {
          existing = byPhone
          matchedBy = 'phone'
        }
      }

      if (!existing && match.email) {
        const { data: byEmail } = await supabase
          .from('customers')
          .select('id, name')
          .eq('business_id', businessId)
          .eq('email', match.email)
          .maybeSingle()
        if (byEmail) {
          existing = byEmail
          matchedBy = 'email'
        }
      }

      if (existing) {
        return NextResponse.json(
          {
            error: `A customer already exists with this ${matchedBy}`,
            existing: { id: existing.id, name: existing.name, matchedBy },
          },
          { status: 409 },
        )
      }
    }

    const { data: customer, error } = await supabase
      .from('customers')
      .insert({
        business_id: businessId,
        name: identity.name,
        phone: identity.phone ?? null,
        email: identity.email ?? null,
        address: parsed.data.address ?? null,
        notes: parsed.data.notes ?? null,
        status: 'active',
      })
      .select('id, name, phone, email, address, notes, status, created_at, updated_at')
      .single()

    if (error) {
      if (isUniqueViolation(error)) {
        return NextResponse.json({ error: 'A customer with this phone or email already exists' }, { status: 409 })
      }
      logger.error('Customer creation failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to create customer' }, { status: 500 })
    }

    // Automation dispatch: customer.created
    dispatchAutomationEvent({
      supabase,
      businessId,
      triggerType: 'customer.created',
      entityId: customer.id,
      entityType: 'customer',
      context: { name: customer.name, phone: customer.phone, email: customer.email },
    })

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'customers.created',
        tableName: 'customers',
        recordId: customer.id,
        newData: { name: customer.name, phone: customer.phone, email: customer.email },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Customer created', data: customer }, { status: 201 })
  } catch (err) {
    logger.error('Create customer error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to create customer' }, { status: 500 })
  }
}
