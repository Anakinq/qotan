/**
 * Marketing scheduler (Phase 7).
 *
 * Processes scheduled content items and the publication queue.
 * The cron route calls findPendingMarketingBusinesses to discover
 * businesses with work, then processes each one.
 */

import { logger } from '@/lib/logger'
import { registerConcreteChannelAdapters } from '@/lib/channels/providers'
import { isBusinessAvailable } from '@/lib/auth/tenant'
import { processPendingPublications, enqueuePublication } from './publishing'
import { transitionContentStatus } from './content'
import type { ContentStatus, MarketingChannel } from './types'

// ---------------------------------------------------------------------------
// Business discovery
// ---------------------------------------------------------------------------

const DISCOVERY_ROW_CAP = 10000

/**
 * Find businesses with pending marketing work:
 *   - Scheduled content past its scheduled_at time
 *   - Publications in queued/processing/failed states
 */
export async function findPendingMarketingBusinesses(supabase: any): Promise<string[]> {
  const now = new Date()
  const ids = new Set<string>()

  // 1. Content scheduled for now or earlier
  const { data: scheduledContent } = await supabase
    .from('marketing_content')
    .select('business_id')
    .eq('status', 'scheduled')
    .lte('scheduled_at', now.toISOString())
    .limit(DISCOVERY_ROW_CAP)

  if (scheduledContent) {
    for (const row of scheduledContent) {
      if (typeof row.business_id === 'string') ids.add(row.business_id)
    }
  }

  // 2. Publications with work (queued, stale processing, retryable failed)
  const staleCutoff = new Date(now.getTime() - 5 * 60_000).toISOString()
  const retryCutoff = new Date(now.getTime() - 60_000).toISOString()

  const [queued, stale, retryable] = await Promise.all([
    supabase
      .from('marketing_publications')
      .select('business_id')
      .eq('status', 'queued')
      .limit(DISCOVERY_ROW_CAP),
    supabase
      .from('marketing_publications')
      .select('business_id')
      .eq('status', 'processing')
      .lt('claimed_at', staleCutoff)
      .limit(DISCOVERY_ROW_CAP),
    supabase
      .from('marketing_publications')
      .select('business_id')
      .eq('status', 'failed')
      .lt('attempt_count', 3)
      .lt('claimed_at', retryCutoff)
      .limit(DISCOVERY_ROW_CAP),
  ])

  for (const result of [queued, stale, retryable]) {
    if (result.error) {
      logger.error('Marketing discovery query failed', { error: result.error.message })
      continue
    }
    for (const row of result.data ?? []) {
      if (typeof row.business_id === 'string') ids.add(row.business_id)
    }
  }

  return [...ids]
}

// ---------------------------------------------------------------------------
// Scheduled content processing
// ---------------------------------------------------------------------------

/**
 * Find content items that are scheduled past their scheduled_at time and
 * enqueue publications for them.
 */
export async function processScheduledContent(
  supabase: any,
  businessId: string,
): Promise<number> {
  const now = new Date()

  const { data: readyContent, error } = await supabase
    .from('marketing_content')
    .select(`
      id,
      campaign_id,
      channel,
      marketing_content_products (
        product_id
      )
    `)
    .eq('business_id', businessId)
    .eq('status', 'scheduled')
    .lte('scheduled_at', now.toISOString())
    .limit(50)

  if (error || !readyContent || readyContent.length === 0) {
    return 0
  }

  let processed = 0

  for (const content of readyContent) {
    try {
      // Find a connected connection for this channel
      const channelConnectionId = await findChannelConnection(
        supabase,
        businessId,
        content.channel,
      )

      // Enqueue publication
      const idempotencyKey = `marketing:${content.id}:${content.channel}`
      await enqueuePublication(
        supabase,
        businessId,
        content.id,
        content.campaign_id,
        content.channel as MarketingChannel,
        channelConnectionId,
        idempotencyKey,
      )

      // Transition content to publishing
      await transitionContentStatus(
        supabase,
        businessId,
        content.id,
        'publishing' as ContentStatus,
        'system', // system-initiated transition
      )

      processed++
    } catch (err) {
      logger.error('Failed to process scheduled marketing content', {
        businessId,
        contentId: content.id,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return processed
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function findChannelConnection(
  supabase: any,
  businessId: string,
  channel: string,
): Promise<string | null> {
  const { data } = await supabase
    .from('channel_connections')
    .select('id')
    .eq('business_id', businessId)
    .eq('channel', channel)
    .eq('enabled', true)
    .eq('status', 'connected')
    .eq('outbound_enabled', true)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()

  return data?.id ?? null
}

// ---------------------------------------------------------------------------
// Full sweep entry point
// ---------------------------------------------------------------------------

export interface MarketingSweepResult {
  businesses: number
  scheduledProcessed: number
  publicationsProcessed: number
  publicationsSent: number
  publicationsFailed: number
  at: string
}

/**
 * Full marketing sweep: process scheduled content + publication queue.
 * Called by the cron route.
 */
export async function runMarketingSweep(supabase: any): Promise<MarketingSweepResult> {
  registerConcreteChannelAdapters()

  const discoveredBusinessIds = await findPendingMarketingBusinesses(supabase)
  const availableBusinesses = await Promise.all(
    discoveredBusinessIds.map(async (businessId) => ({
      businessId,
      available: await isBusinessAvailable(supabase, businessId),
    })),
  )
  const businessIds = availableBusinesses
    .filter(({ available }) => available)
    .map(({ businessId }) => businessId)
  let scheduledProcessed = 0
  let publicationsProcessed = 0
  let publicationsSent = 0
  let publicationsFailed = 0

  for (const businessId of businessIds) {
    // 1. Process scheduled content -> enqueue publications
    const scheduled = await processScheduledContent(supabase, businessId)
    scheduledProcessed += scheduled

    // 2. Process publication queue
    const pubResult = await processPendingPublications(supabase, businessId)
    publicationsProcessed += pubResult.processed
    publicationsSent += pubResult.sent
    publicationsFailed += pubResult.failed
  }

  return {
    businesses: businessIds.length,
    scheduledProcessed,
    publicationsProcessed,
    publicationsSent,
    publicationsFailed,
    at: new Date().toISOString(),
  }
}
