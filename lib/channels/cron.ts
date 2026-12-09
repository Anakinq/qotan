/**
 * Durable channel sweep support (Phase 4.4E).
 *
 * The /api/cron/channels route is a lightweight scheduler that discovers
 * businesses with pending channel work and drains each one with the SAME
 * idempotent, claim-based processors the fire-and-forget bridge uses. A missed
 * bridge trigger is therefore no longer a permanently lost message: the next
 * sweep re-claims it.
 *
 * Discovery uses the same eligibility rules as the queues themselves:
 *   inbound AI  -> ai_status IS NULL | stale 'processing' | retryable 'failed'
 *   outbound    -> 'queued'          | stale 'processing' | retryable 'failed'
 *
 * Row sets are bounded; this is a drain loop, not a bulk table scan.
 */

import {
  DEFAULT_CHANNEL_AI_CLAIM_TTL_MS,
  DEFAULT_CHANNEL_AI_MAX_ATTEMPTS,
  DEFAULT_CHANNEL_AI_RETRY_DELAY_MS,
} from './ai/queue'
import {
  DEFAULT_CHANNEL_OUTBOUND_CLAIM_TTL_MS,
  DEFAULT_CHANNEL_OUTBOUND_MAX_ATTEMPTS,
  DEFAULT_CHANNEL_OUTBOUND_RETRY_DELAY_MS,
} from './outbound/queue'
import type { ChannelDb } from './types'
import { isBusinessAvailable } from '@/lib/auth/tenant'

const DISCOVERY_ROW_CAP = 10000

async function pendingBusinessesFromChannelMessages(admin: ChannelDb, now: Date): Promise<string[]> {
  const staleCutoff = new Date(now.getTime() - DEFAULT_CHANNEL_AI_CLAIM_TTL_MS).toISOString()
  const retryCutoff = new Date(now.getTime() - DEFAULT_CHANNEL_AI_RETRY_DELAY_MS).toISOString()
  const base = () =>
    admin
      .from('channel_messages')
      .select('business_id')
      .eq('direction', 'inbound')
      .eq('message_type', 'text')
      .limit(DISCOVERY_ROW_CAP)

  const [fresh, stale, retryable] = await Promise.all([
    base().is('ai_status', null),
    base().eq('ai_status', 'processing').lt('ai_claimed_at', staleCutoff),
    base()
      .eq('ai_status', 'failed')
      .lt('ai_attempt_count', DEFAULT_CHANNEL_AI_MAX_ATTEMPTS)
      .lt('ai_claimed_at', retryCutoff),
  ])

  const ids = new Set<string>()
  for (const result of [fresh, stale, retryable]) {
    if (result.error) throw result.error
    for (const row of result.data ?? []) {
      const id = row.business_id
      if (typeof id === 'string') ids.add(id)
    }
  }
  return [...ids]
}

async function pendingBusinessesFromChannelOutbound(admin: ChannelDb, now: Date): Promise<string[]> {
  const staleCutoff = new Date(now.getTime() - DEFAULT_CHANNEL_OUTBOUND_CLAIM_TTL_MS).toISOString()
  const retryCutoff = new Date(now.getTime() - DEFAULT_CHANNEL_OUTBOUND_RETRY_DELAY_MS).toISOString()
  const base = () => admin.from('channel_outbound_messages').select('business_id').limit(DISCOVERY_ROW_CAP)

  const [queued, stale, retryable] = await Promise.all([
    base().eq('status', 'queued'),
    base().eq('status', 'processing').lt('claimed_at', staleCutoff),
    base()
      .eq('status', 'failed')
      .lt('attempt_count', DEFAULT_CHANNEL_OUTBOUND_MAX_ATTEMPTS)
      .lt('claimed_at', retryCutoff),
  ])

  const ids = new Set<string>()
  for (const result of [queued, stale, retryable]) {
    if (result.error) throw result.error
    for (const row of result.data ?? []) {
      const id = row.business_id
      if (typeof id === 'string') ids.add(id)
    }
  }
  return [...ids]
}

/** Union of businesses with pending inbound-AI or outbound work, deduplicated. */
export async function findPendingChannelBusinesses(admin: ChannelDb, now: Date = new Date()): Promise<string[]> {
  const [ai, outbound] = await Promise.all([
    pendingBusinessesFromChannelMessages(admin, now),
    pendingBusinessesFromChannelOutbound(admin, now),
  ])
  const candidates = [...new Set([...ai, ...outbound])]
  const availability = await Promise.all(
    candidates.map(async (businessId) => ({
      businessId,
      available: await isBusinessAvailable(admin, businessId),
    })),
  )
  return availability.filter(({ available }) => available).map(({ businessId }) => businessId)
}
