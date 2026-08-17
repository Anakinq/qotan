import { NextResponse } from 'next/server'

import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { writeAuditLog, auditContextFromRequest } from '@/lib/audit'
import { logger } from '@/lib/logger'
import { createContent } from '@/lib/marketing/content'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const businessId = searchParams.get('businessId')
  const campaignId = searchParams.get('campaignId')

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
      .from('marketing_content')
      .select('*, marketing_content_products(id, product_id, variant_id)', { count: 'exact' })
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })

    if (campaignId) {
      query = query.eq('campaign_id', campaignId)
    }

    if (status) {
      query = query.eq('status', status)
    }

    const { data, error, count } = await query.range(from, from + pageSize - 1)

    if (error) {
      logger.error('Failed to list content', { error: error.message })
      return NextResponse.json({ error: 'Failed to list content' }, { status: 500 })
    }

    return NextResponse.json({
      ok: true,
      data: data ?? [],
      total: count ?? 0,
      page,
      pageSize,
    })
  } catch (error) {
    logger.error('Content list error', { error: error instanceof Error ? error.message : String(error) })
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
    const { campaignId, channel, contentType, subject, body: contentBody, hashtags, mediaUrls, productIds } = body

    if (!campaignId || !channel || !contentBody) {
      return NextResponse.json({ error: 'campaignId, channel, and body are required' }, { status: 400 })
    }

    const contentId = await createContent(
      await createServerSupabaseClient(),
      businessId,
      auth.userId,
      {
        campaignId,
        channel,
        contentType,
        subject,
        body: contentBody,
        hashtags,
        mediaUrls,
        productIds,
      },
    )

    await writeAuditLog({
      userId: auth.userId,
      businessId,
      action: 'content.created',
      tableName: 'marketing_content',
      recordId: contentId,
      newData: { channel, contentType, campaignId },
    }, auditContextFromRequest(request))

    return NextResponse.json({ ok: true, data: { id: contentId } }, { status: 201 })
  } catch (error) {
    logger.error('Content create error', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Internal error' }, { status: 500 })
  }
}
