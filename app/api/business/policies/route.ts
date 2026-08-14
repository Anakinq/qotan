import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { policyCreateSchema, policyListQuerySchema } from '@/lib/validation/schemas'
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

    const query = policyListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))

    if (!query.success) {
      return NextResponse.json({ error: 'Invalid query parameters', details: query.error.flatten() }, { status: 400 })
    }

    const { type, status, page, pageSize } = query.data

    const supabase = await createServerSupabaseClient()

    const base = supabase.from('business_policies').select('id', { count: 'exact', head: true }).eq('business_id', businessId)
    if (type) base.eq('type', type)
    if (status) base.eq('is_active', status === 'active')

    const { count, error: countError } = await base

    if (countError) {
      logger.error('Policy count failed', { businessId, error: countError.message })
      return NextResponse.json({ error: 'Unable to fetch policies' }, { status: 500 })
    }

    let dataQuery = supabase
      .from('business_policies')
      .select('*')
      .eq('business_id', businessId)

    if (type) dataQuery = dataQuery.eq('type', type)
    if (status) dataQuery = dataQuery.eq('is_active', status === 'active')

    const offset = (page - 1) * pageSize
    const { data, error } = await dataQuery.order('created_at', { ascending: false }).range(offset, offset + pageSize - 1)

    if (error) {
      logger.error('Policy list failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch policies' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: data ?? [], total: count ?? 0, page, pageSize })
  } catch (err) {
    logger.error('Get policies error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch policies' }, { status: 500 })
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
    const parsed = policyCreateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid policy payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const input = parsed.data
    const activate = true

    const supabase = await createServerSupabaseClient()

    if (activate) {
      const { error: deactivateError } = await supabase
        .from('business_policies')
        .update({ is_active: false })
        .eq('business_id', businessId)
        .eq('type', input.type)
        .eq('is_active', true)

      if (deactivateError) {
        logger.error('Policy sibling deactivation failed', { businessId, error: deactivateError.message })
        return NextResponse.json({ error: 'Unable to create policy' }, { status: 500 })
      }
    }

    const { data: policy, error } = await supabase
      .from('business_policies')
      .insert({
        business_id: businessId,
        type: input.type,
        title: input.title,
        content: input.content,
        version: '1.0',
        is_active: activate,
      })
      .select('*')
      .single()

    if (error || !policy) {
      logger.error('Policy creation failed', { businessId, error: error?.message })
      return NextResponse.json({ error: 'Unable to create policy' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: activate ? 'knowledge.policies.activated' : 'knowledge.policies.created',
        tableName: 'business_policies',
        recordId: policy.id,
        newData: { type: policy.type, title: policy.title, version: policy.version, is_active: policy.is_active },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Policy created', data: policy }, { status: 201 })
  } catch (err) {
    logger.error('Create policy error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to create policy' }, { status: 500 })
  }
}
