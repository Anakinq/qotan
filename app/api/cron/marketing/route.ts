import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { logger } from '@/lib/logger'
import { runMarketingSweep } from '@/lib/marketing/scheduler'
import { requireCronSecret } from '@/lib/cron/auth'

export const dynamic = 'force-dynamic'

/**
 * Marketing sweep cron endpoint.
 *
 * Triggered by an external scheduler (e.g. Vercel Cron) with the shared secret
 * in the `x-qotan-cron-secret` header. Processes scheduled content items and
 * drains the publication queue.
 */
export async function GET(request: Request) {
  const unauthorized = requireCronSecret(request, 'CRON_MARKETING_SECRET')
  if (unauthorized) return unauthorized

  try {
    const admin = createAdminSupabaseClient()
    const result = await runMarketingSweep(admin)

    return NextResponse.json({ ok: true, data: result })
  } catch (error) {
    logger.error('Marketing cron sweep failed', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Sweep failed' }, { status: 500 })
  }
}
