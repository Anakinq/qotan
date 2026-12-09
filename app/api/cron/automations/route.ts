import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { logger } from '@/lib/logger'
import { sweepAutomationQueue } from '@/lib/automation/queue'
import { sweepScheduledRules } from '@/lib/automation/scheduler'
import { requireCronSecret } from '@/lib/cron/auth'

export const dynamic = 'force-dynamic'

/**
 * Automation sweep cron endpoint.
 *
 * Processes:
 *   1. Queued/failed/stale automation runs (queue sweep)
 *   2. Scheduled rules due to fire (scheduler sweep)
 *
 * Triggered by an external scheduler with the shared secret
 * in the `x-qotan-cron-secret` header.
 */
export async function GET(request: Request) {
  const unauthorized = requireCronSecret(request, 'CRON_AUTOMATIONS_SECRET')
  if (unauthorized) return unauthorized

  try {
    const admin = createAdminSupabaseClient()

    const [queueResult, scheduleResult] = await Promise.all([
      sweepAutomationQueue(admin),
      sweepScheduledRules(admin),
    ])

    return NextResponse.json({
      ok: true,
      data: {
        queue: queueResult,
        schedule: scheduleResult,
      },
    })
  } catch (error) {
    logger.error('Automation cron sweep failed', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Sweep failed' }, { status: 500 })
  }
}
