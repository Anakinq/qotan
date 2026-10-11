import { NextResponse } from 'next/server'

import { runDailyBriefingCron } from '@/lib/briefing'
import { requireCronSecret } from '@/lib/cron/auth'

export const dynamic = 'force-dynamic'

/**
 * Daily briefing cron — generates briefings for all businesses with
 * `briefing_enabled=true`. Protected by `x-qotan-cron-secret` header
 * matching `CRON_BRIEFING_SECRET`.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const auth = requireCronSecret(request, 'CRON_BRIEFING_SECRET')
  if (auth) return auth

  try {
    await runDailyBriefingCron()
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'Briefing cron failed' }, { status: 500 })
  }
}