import { NextResponse } from 'next/server'

import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { writeAuditLog, auditContextFromRequest } from '@/lib/audit'
import { logger } from '@/lib/logger'
import { updateContent, transitionContentStatus } from '@/lib/marketing/content'
import { CONTENT_STATUSES } from '@/lib/marketing/constants'
import type { ContentStatus } from '@/lib/marketing/types'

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
    const supabase = createAdminSupabaseClient()

    const { data, error } = await supabase
      .from('marketing_content')
      .select('*, marketing_content_products(id, product_id, variant_id)')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (error || !data) {
      return NextResponse.json({ error: 'Content not found' }, { status: 404 })
    }

    return NextResponse.json({ ok: true, data })
  } catch (error) {
    logger.error('Content get error', { error: error instanceof Error ? error.message : String(error) })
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

    // Handle status transitions
    if (body.status && CONTENT_STATUSES.includes(body.status)) {
      await transitionContentStatus(
        supabase,
        businessId,
        id,
        body.status as ContentStatus,
        auth.userId,
        {
          rejectionReason: body.rejectionReason,
          scheduledAt: body.scheduledAt,
          timezone: body.timezone,
        },
      )

      await writeAuditLog({
        userId: auth.userId,
        businessId,
        action: `content.${body.status === 'pending_approval' ? 'submitted_for_approval' : body.status}`,
        tableName: 'marketing_content',
        recordId: id,
        newData: { status: body.status },
      }, auditContextFromRequest(request))

      return NextResponse.json({ ok: true })
    }

    // Field updates
    await updateContent(supabase, businessId, id, {
      subject: body.subject,
      body: body.body,
      hashtags: body.hashtags,
      mediaUrls: body.mediaUrls,
      productIds: body.productIds,
    })

    await writeAuditLog({
      userId: auth.userId,
      businessId,
      action: 'content.updated',
      tableName: 'marketing_content',
      recordId: id,
      newData: body,
    }, auditContextFromRequest(request))

    return NextResponse.json({ ok: true })
  } catch (error) {
    logger.error('Content update error', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Internal error' }, { status: 500 })
  }
}
