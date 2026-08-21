import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { withCorrelation } from '@/lib/correlation'
import { processPendingChannelMessages } from '@/lib/channels/ai/bridge'
import { DEFAULT_CHANNEL_AI_BATCH_SIZE } from '@/lib/channels/ai/queue'
import { findPendingChannelBusinesses } from '@/lib/channels/cron'
import { processPendingChannelOutbound } from '@/lib/channels/outbound/bridge'
import { DEFAULT_CHANNEL_OUTBOUND_BATCH_SIZE } from '@/lib/channels/outbound/queue'
import { registerConcreteChannelAdapters } from '@/lib/channels/providers'
import { logger } from '@/lib/logger'

export const dynamic = 'force-dynamic'

/**
 * Constant-time comparison of the cron secret. Both sides are hashed first so
 * the comparison length never leaks the secret's length.
 */
export function constantTimeEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const hashA = createHash('sha256').update(a).digest()
  const hashB = createHash('sha256').update(b).digest()
  return timingSafeEqual(hashA, hashB)
}

/**
 * Durable channel sweep (Phase 4.4E).
 *
 * Triggered by an external scheduler (e.g. Vercel Cron) with the shared secret
 * in the `x-qotan-cron-secret` header. Discovers businesses with pending
 * channel work and drains each one with the same claim-based processors used by
 * the fire-and-forget bridges. Returns a JSON summary; the sweep is safe to run
 * concurrently with the fire-and-forget path because every claim is a
 * compare-and-swap.
 */
export const GET = withCorrelation(async (request: Request) => {
  const secret = process.env.CRON_CHANNELS_SECRET
  const provided = request.headers.get('x-qotan-cron-secret')

  if (!secret || !provided || !constantTimeEqual(provided, secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    registerConcreteChannelAdapters()
    const admin = createAdminSupabaseClient()

    const businessIds = await findPendingChannelBusinesses(admin)
    let aiProcessed = 0
    let outboundProcessed = 0

    for (const businessId of businessIds) {
      const aiResults = await processPendingChannelMessages(admin, businessId, {
        limit: DEFAULT_CHANNEL_AI_BATCH_SIZE,
      })
      const outboundResults = await processPendingChannelOutbound(admin, businessId, {
        limit: DEFAULT_CHANNEL_OUTBOUND_BATCH_SIZE,
      })
      aiProcessed += aiResults.length
      outboundProcessed += outboundResults.length
    }

    return NextResponse.json({
      ok: true,
      data: {
        businesses: businessIds.length,
        aiProcessed,
        outboundProcessed,
        at: new Date().toISOString(),
      },
    })
  } catch (error) {
    logger.error('Channel cron sweep failed', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Sweep failed' }, { status: 500 })
  }
})
