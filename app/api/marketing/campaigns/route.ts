import { NextResponse } from 'next/server'

import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { writeAuditLog, auditContextFromRequest } from '@/lib/audit'
import { logger } from '@/lib/logger'
import { CAMPAIGN_STATUSES } from '@/lib/marketing/constants'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const businessId = searchParams.get('businessId')

  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const auth = await requireBusinessAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  try {
    const supabase = await createServerSupabaseClient()
    const status = searchParams.get('status')
    const page = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10))
    const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get('pageSize') ?? '20', 10)))
    const from = (page - 1) * pageSize

    let query = supabase
      .from('marketing_campaigns')
      .select('*', { count: 'exact' })
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })

    if (status && CAMPAIGN_STATUSES.includes(status as any)) {
      query = query.eq('status', status)
    }

    const { data, error, count } = await query.range(from, from + pageSize - 1)

    if (error) {
      logger.error('Failed to list campaigns', { error: error.message })
      return NextResponse.json({ error: 'Failed to list campaigns' }, { status: 500 })
    }

    return NextResponse.json({
      ok: true,
      data: data ?? [],
      total: count ?? 0,
      page,
      pageSize,
    })
  } catch (error) {
    logger.error('Campaign list error', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  const { searchParams } = new URL(request.url)
  const businessId = searchParams.get('businessId')

  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const auth = await requireBusinessAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  try {
    const body = await request.json()
    const { name, objective, description, targetSegment, startDate, endDate } = body

    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return NextResponse.json({ error: 'name is required' }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()

    const { data, error } = await supabase
      .from('marketing_campaigns')
      .insert({
        business_id: businessId,
        name: name.trim(),
        objective: objective ?? null,
        description: description ?? null,
        target_segment: targetSegment ?? null,
        start_date: startDate ?? null,
        end_date: endDate ?? null,
        created_by: auth.userId,
        status: 'draft',
      })
      .select('id')
      .single()

    if (error) {
      logger.error('Failed to create campaign', { error: error.message })
      return NextResponse.json({ error: 'Failed to create campaign' }, { status: 500 })
    }

    await writeAuditLog({
      userId: auth.userId,
      businessId,
      action: 'campaign.created',
      tableName: 'marketing_campaigns',
      recordId: data.id,
      newData: { name: name.trim(), objective, description, targetSegment, startDate, endDate },
    }, auditContextFromRequest(request))

    return NextResponse.json({ ok: true, data: { id: data.id } }, { status: 201 })
  } catch (error) {
    logger.error('Campaign create error', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}
