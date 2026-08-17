import { NextResponse } from 'next/server'

import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { writeAuditLog, auditContextFromRequest } from '@/lib/audit'
import { logger } from '@/lib/logger'
import { generateMarketingContent } from '@/lib/marketing/generator'
import type { MarketingChannel, GenerateContentInput } from '@/lib/marketing/types'

export const dynamic = 'force-dynamic'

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
    const { campaignId, channel, productIds, hints } = body

    if (!campaignId || !channel) {
      return NextResponse.json({ error: 'campaignId and channel are required' }, { status: 400 })
    }

    const validChannels: MarketingChannel[] = ['telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'email']
    if (!validChannels.includes(channel)) {
      return NextResponse.json({ error: `Invalid channel. Must be one of: ${validChannels.join(', ')}` }, { status: 400 })
    }

    const result = await generateMarketingContent(
      await createServerSupabaseClient(),
      businessId,
      { campaignId, channel, productIds, hints } as GenerateContentInput,
    )

    await writeAuditLog({
      userId: auth.userId,
      businessId,
      action: 'content.ai_generated',
      tableName: 'marketing_content',
      newData: { channel, campaignId, hasProducts: (productIds?.length ?? 0) > 0 },
    }, auditContextFromRequest(request))

    return NextResponse.json({ ok: true, data: result })
  } catch (error) {
    logger.error('Content generate error', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Internal error' }, { status: 500 })
  }
}
