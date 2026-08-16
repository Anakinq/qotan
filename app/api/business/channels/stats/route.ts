import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessManagerAccess } from '@/lib/auth/route-protection'
import { getChannelQueueStats } from '@/lib/channels/stats'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'

/**
 * Manager-only: per-connection queue observability (pending / in-flight /
 * retryable-failed / terminal-failed across the inbound-AI and outbound
 * pipelines). This is a health surface, not an analytics system.
 */
export async function GET(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessManagerAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()

    const data = await getChannelQueueStats(supabase, businessId)

    return NextResponse.json({ ok: true, data })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Channel stats error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to load channel stats' }, { status: 500 })
  }
}
