import { NextResponse } from 'next/server'

import { runHourlyBriefingCron } from '@/lib/briefing'
import { requireCronSecret } from '@/lib/cron/auth'

export const dynamic = 'force-dynamic'

/**
 * Hourly briefing cron — generates briefings for businesses whose
 * `briefing_time` (in their timezone, default Africa/Lagos) matches the current UTC hour.
 * Protected by `x-qotan-cron-secret` header matching `CRON_BRIEFING_SECRET`.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const auth = requireCronSecret(request, 'CRON_BRIEFING_SECRET')
  if (auth) return auth

  try {
    await runHourlyBriefingCron()
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'Briefing cron failed' }, { status: 500 })
  }
}