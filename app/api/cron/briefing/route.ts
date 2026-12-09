import { NextResponse } from 'next/server'

import { runHourlyBriefingCron } from '@/lib/briefing'
import { requireCronSecret } from '@/lib/cron/auth'

export const dynamic = 'force-dynamic'

/**
 * Hourly briefing cron — generates briefings for businesses whose
 * `briefing_time` (in their timezone, default Africa/Lagos) matches the current UTC hour.
 * Protected by `x-qotan-cron-secret` header matching `CRON_BRIEFING_SECRET`.
 */
async function handleBriefingCron(request: Request): Promise<NextResponse> {
  const auth = requireCronSecret(request, 'CRON_BRIEFING_SECRET')
  if (auth) return auth

  try {
    await runHourlyBriefingCron()
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'Briefing cron failed' }, { status: 500 })
  }
}

// Vercel Cron invokes configured routes with GET. Keep POST for existing
// manual callers while supporting the scheduled production trigger.
export const GET = handleBriefingCron
export const POST = handleBriefingCron
