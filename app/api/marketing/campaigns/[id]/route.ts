import { NextResponse } from 'next/server'

import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { createServerSupabaseClient, createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { writeAuditLog, auditContextFromRequest } from '@/lib/audit'
import { logger } from '@/lib/logger'
import { transitionCampaignStatus } from '@/lib/marketing/campaigns'
import { CAMPAIGN_STATUSES } from '@/lib/marketing/constants'
import type { CampaignStatus } from '@/lib/marketing/types'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ id: string }> }

export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params
  const { searchParams } = new URL(request.url)
  const businessId = searchParams.get('businessId')

  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const auth = await requireBusinessAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  try {
    const supabase = await createServerSupabaseClient()

    const { data, error } = await supabase
      .from('marketing_campaigns')
      .select('*')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (error || !data) {
      return NextResponse.json({ error: 'Campaign not found' }, { status: 404 })
    }

    // Also fetch content items
    const { data: content } = await supabase
      .from('marketing_content')
      .select('*, marketing_content_products(id, product_id, variant_id)')
      .eq('campaign_id', id)
      .eq('business_id', businessId)
      .order('created_at', { ascending: true })

    return NextResponse.json({ ok: true, data: { ...data, content: content ?? [] } })
  } catch (error) {
    logger.error('Campaign get error', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params
  const { searchParams } = new URL(request.url)
  const businessId = searchParams.get('businessId')

  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const auth = await requireBusinessAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  try {
    const body = await request.json()
    const supabase = createAdminSupabaseClient()

    // Read current campaign for audit
    const { data: current } = await supabase
      .from('marketing_campaigns')
      .select('*')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (!current) {
      return NextResponse.json({ error: 'Campaign not found' }, { status: 404 })
    }

    // Handle status transitions
    if (body.status && CAMPAIGN_STATUSES.includes(body.status)) {
      await transitionCampaignStatus(
        supabase,
        businessId,
        id,
        body.status as CampaignStatus,
        auth.userId,
        { cancelReason: body.cancelReason },
      )

      await writeAuditLog({
        userId: auth.userId,
        businessId,
        action: `campaign.${body.status === 'pending_approval' ? 'submitted_for_approval' : body.status}`,
        tableName: 'marketing_campaigns',
        recordId: id,
        oldData: { status: current.status },
        newData: { status: body.status },
      }, auditContextFromRequest(request))

      return NextResponse.json({ ok: true })
    }

    // Field updates (only allowed in draft/pending_approval)
    if (current.status !== 'draft' && current.status !== 'pending_approval') {
      return NextResponse.json({ error: 'Cannot edit campaign in current state' }, { status: 422 })
    }

    const updates: Record<string, unknown> = {}
    if (body.name !== undefined) updates.name = body.name
    if (body.objective !== undefined) updates.objective = body.objective
    if (body.description !== undefined) updates.description = body.description
    if (body.targetSegment !== undefined) updates.target_segment = body.targetSegment
    if (body.startDate !== undefined) updates.start_date = body.startDate
    if (body.endDate !== undefined) updates.end_date = body.endDate

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No updates provided' }, { status: 400 })
    }

    updates.updated_at = new Date().toISOString()

    const { error } = await supabase
      .from('marketing_campaigns')
      .update(updates)
      .eq('id', id)
      .eq('business_id', businessId)

    if (error) {
      logger.error('Failed to update campaign', { error: error.message })
      return NextResponse.json({ error: 'Failed to update campaign' }, { status: 500 })
    }

    await writeAuditLog({
      userId: auth.userId,
      businessId,
      action: 'campaign.updated',
      tableName: 'marketing_campaigns',
      recordId: id,
      oldData: current,
      newData: { ...current, ...updates },
    }, auditContextFromRequest(request))

    return NextResponse.json({ ok: true })
  } catch (error) {
    logger.error('Campaign update error', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}
