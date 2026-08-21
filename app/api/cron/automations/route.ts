import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { logger } from '@/lib/logger'
import { sweepAutomationQueue } from '@/lib/automation/queue'
import { sweepScheduledRules } from '@/lib/automation/scheduler'

export const dynamic = 'force-dynamic'

function constantTimeEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const hashA = createHash('sha256').update(a).digest()
  const hashB = createHash('sha256').update(b).digest()
  return timingSafeEqual(hashA, hashB)
}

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
  const secret = process.env.CRON_AUTOMATIONS_SECRET
  const provided = request.headers.get('x-qotan-cron-secret')

  if (!secret || !provided || !constantTimeEqual(provided, secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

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
