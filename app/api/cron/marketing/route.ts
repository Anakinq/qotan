import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { logger } from '@/lib/logger'
import { runMarketingSweep } from '@/lib/marketing/scheduler'

export const dynamic = 'force-dynamic'

function constantTimeEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const hashA = createHash('sha256').update(a).digest()
  const hashB = createHash('sha256').update(b).digest()
  return timingSafeEqual(hashA, hashB)
}

/**
 * Marketing sweep cron endpoint.
 *
 * Triggered by an external scheduler (e.g. Vercel Cron) with the shared secret
 * in the `x-qotan-cron-secret` header. Processes scheduled content items and
 * drains the publication queue.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_MARKETING_SECRET
  const provided = request.headers.get('x-qotan-cron-secret')

  if (!secret || !provided || !constantTimeEqual(provided, secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const admin = createAdminSupabaseClient()
    const result = await runMarketingSweep(admin)

    return NextResponse.json({ ok: true, data: result })
  } catch (error) {
    logger.error('Marketing cron sweep failed', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Sweep failed' }, { status: 500 })
  }
}
