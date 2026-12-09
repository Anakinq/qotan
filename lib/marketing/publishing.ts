/**
 * Marketing publication bridge (Phase 7).
 *
 * Connects marketing_publications rows to the channel adapter's sendMessage.
 * Follows the same CAS claim + delivery pattern as lib/channels/outbound/bridge.ts
 * but simplified for one-way marketing (no conversation, no identity resolution).
 *
 * Only channels with registered adapters (telegram, whatsapp) are publishable.
 * Other channels are schema-allowed but blocked at the bridge level.
 */

import { logger } from '@/lib/logger'
import { getChannel } from '@/lib/channels/registry'
import { getChannelOutboundSecret } from '@/lib/channels/secrets'
import { isBusinessAvailable } from '@/lib/auth/tenant'
import type { ChannelType, OutboundMessage } from '@/lib/channels/types'

import {
  PUBLISHABLE_CHANNELS,
  PUBLICATION_MAX_CLAIMS_PER_TICK,
  PUBLICATION_MAX_ATTEMPTS,
  PUBLICATION_RETRY_BACKOFF_MS,
} from './constants'
import type { MarketingChannel, PublicationStatus, PublishResult } from './types'
import {
  ChannelNotPublishableError,
  PublicationClaimError,
  PublicationSendError,
} from './errors'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface PublicationRow {
  id: string
  business_id: string
  content_id: string
  campaign_id: string
  channel: string
  channel_connection_id: string | null
  status: string
  attempt_count: number
  claimed_at: string | null
  last_error: Record<string, unknown> | null
  idempotency_key: string
}

// ---------------------------------------------------------------------------
// Channel guard
// ---------------------------------------------------------------------------

function assertPublishableChannel(channel: MarketingChannel): void {
  if (!(PUBLISHABLE_CHANNELS as readonly string[]).includes(channel)) {
    throw new ChannelNotPublishableError(channel)
  }
}

// ---------------------------------------------------------------------------
// CAS claim
// ---------------------------------------------------------------------------

/**
 * Claim a batch of publications for processing. Follows the same CAS pattern
 * as lib/channels/outbound/queue.ts claimChannelOutboundBatch.
 */
export async function claimPublicationBatch(
  supabase: any,
  businessId: string,
  limit = PUBLICATION_MAX_CLAIMS_PER_TICK,
): Promise<PublicationRow[]> {
  const now = new Date()
  const staleCutoff = new Date(now.getTime() - 5 * 60_000).toISOString() // 5 min claim TTL
  const retryCutoff = new Date(now.getTime() - PUBLICATION_RETRY_BACKOFF_MS[0]).toISOString()

  // Collect eligible candidates from three categories
  const candidates: PublicationRow[] = []

  // 1. Fresh queued
  const { data: queued } = await supabase
    .from('marketing_publications')
    .select('*')
    .eq('business_id', businessId)
    .eq('status', 'queued')
    .order('created_at', { ascending: true })
    .limit(limit)

  if (queued) candidates.push(...queued)

  // 2. Stale processing (stuck claim)
  const { data: staleProcessing } = await supabase
    .from('marketing_publications')
    .select('*')
    .eq('business_id', businessId)
    .eq('status', 'processing')
    .lt('claimed_at', staleCutoff)
    .order('created_at', { ascending: true })
    .limit(limit)

  if (staleProcessing) candidates.push(...staleProcessing)

  // 3. Retryable failed
  const { data: retryableFailed } = await supabase
    .from('marketing_publications')
    .select('*')
    .eq('business_id', businessId)
    .eq('status', 'failed')
    .lt('attempt_count', PUBLICATION_MAX_ATTEMPTS)
    .lt('claimed_at', retryCutoff)
    .order('created_at', { ascending: true })
    .limit(limit)

  if (retryableFailed) candidates.push(...retryableFailed)

  // Dedupe by id
  const seen = new Set<string>()
  const unique = candidates.filter((row) => {
    if (seen.has(row.id)) return false
    seen.add(row.id)
    return true
  })

  // CAS claim each candidate
  const claimed: PublicationRow[] = []
  for (const candidate of unique.slice(0, limit)) {
    const result = await claimPublicationRow(supabase, businessId, candidate, now, staleCutoff, retryCutoff)
    if (result) claimed.push(result)
  }

  return claimed
}

async function claimPublicationRow(
  supabase: any,
  businessId: string,
  candidate: PublicationRow,
  now: Date,
  staleCutoff: string,
  retryCutoff: string,
): Promise<PublicationRow | null> {
  const status = candidate.status as PublicationStatus
  const attemptCount = candidate.attempt_count ?? 0

  let query = supabase
    .from('marketing_publications')
    .update({
      status: 'processing',
      claimed_at: now.toISOString(),
      attempt_count: attemptCount + 1,
    })
    .eq('business_id', businessId)
    .eq('id', candidate.id)

  if (status === 'queued') {
    query = query.eq('status', 'queued')
  } else if (status === 'processing') {
    query = query.eq('status', 'processing').lt('claimed_at', staleCutoff)
  } else if (status === 'failed') {
    query = query.eq('status', 'failed').lt('attempt_count', PUBLICATION_MAX_ATTEMPTS).lt('claimed_at', retryCutoff)
  } else {
    return null
  }

  const { data, error } = await query.select('*').maybeSingle()

  if (error) {
    logger.error('Marketing publication claim failed', {
      businessId,
      publicationId: candidate.id,
      error: error.message,
    })
    return null
  }

  return (data as PublicationRow | null) ?? null
}

// ---------------------------------------------------------------------------
// Terminal transitions (CAS-guarded)
// ---------------------------------------------------------------------------

export async function markPublicationSent(
  supabase: any,
  businessId: string,
  publicationId: string,
  providerMessageId?: string | null,
): Promise<void> {
  const { error } = await supabase
    .from('marketing_publications')
    .update({
      status: 'sent',
      sent_at: new Date().toISOString(),
      provider_message_id: providerMessageId ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq('business_id', businessId)
    .eq('id', publicationId)
    .eq('status', 'processing') // CAS guard

  if (error) {
    logger.error('Marketing publication mark-sent failed', { businessId, publicationId, error: error.message })
  }
}

export async function markPublicationFailed(
  supabase: any,
  businessId: string,
  publicationId: string,
  error: { code: string; message: string; retryable: boolean },
): Promise<void> {
  const { error: updateError } = await supabase
    .from('marketing_publications')
    .update({
      status: 'failed',
      failed_at: new Date().toISOString(),
      last_error: error,
      updated_at: new Date().toISOString(),
    })
    .eq('business_id', businessId)
    .eq('id', publicationId)
    .eq('status', 'processing') // CAS guard

  if (updateError) {
    logger.error('Marketing publication mark-failed failed', {
      businessId,
      publicationId,
      error: updateError.message,
    })
  }
}

// ---------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------

/**
 * Process a single claimed publication: validate connection, fetch credential,
 * send via adapter, mark terminal.
 */
async function processClaimedPublication(
  supabase: any,
  businessId: string,
  publication: PublicationRow,
): Promise<PublishResult> {
  const publicationId = publication.id
  const channel = publication.channel as MarketingChannel
  const attempt = publication.attempt_count ?? 1

  if (!(await isBusinessAvailable(supabase, businessId))) {
    await markPublicationFailed(supabase, businessId, publicationId, {
      code: 'BUSINESS_UNAVAILABLE',
      message: 'Business workspace is unavailable.',
      retryable: true,
    })
    return { publicationId, ok: false, error: 'Business workspace is unavailable.' }
  }

  // 1. Assert publishable channel
  assertPublishableChannel(channel)

  // 2. Validate connection
  if (!publication.channel_connection_id) {
    const failResult: PublishResult = {
      publicationId,
      ok: false,
      error: 'Publication has no channel connection.',
    }
    await markPublicationFailed(supabase, businessId, publicationId, {
      code: 'CONNECTION_MISSING',
      message: 'Publication has no channel connection.',
      retryable: false,
    })
    return failResult
  }

  // 3. Check connection exists, is enabled, matches channel
  const { data: connection, error: connError } = await supabase
    .from('channel_connections')
    .select('id, channel, enabled, status, outbound_enabled')
    .eq('business_id', businessId)
    .eq('id', publication.channel_connection_id)
    .maybeSingle()

  if (connError || !connection) {
    await markPublicationFailed(supabase, businessId, publicationId, {
      code: 'CONNECTION_NOT_FOUND',
      message: 'Channel connection not found.',
      retryable: false,
    })
    return { publicationId, ok: false, error: 'Channel connection not found.' }
  }

  if (!connection.enabled || connection.status !== 'connected' || connection.outbound_enabled === false) {
    await markPublicationFailed(supabase, businessId, publicationId, {
      code: 'CONNECTION_DISABLED',
      message: 'Channel connection is not enabled for outbound.',
      retryable: false,
    })
    return { publicationId, ok: false, error: 'Channel connection is not enabled for outbound.' }
  }

  // 4. Fetch content
  const { data: content, error: contentError } = await supabase
    .from('marketing_content')
    .select('id, body, subject, channel')
    .eq('id', publication.content_id)
    .eq('business_id', businessId)
    .maybeSingle()

  if (contentError || !content) {
    await markPublicationFailed(supabase, businessId, publicationId, {
      code: 'CONTENT_NOT_FOUND',
      message: 'Marketing content not found.',
      retryable: false,
    })
    return { publicationId, ok: false, error: 'Content not found.' }
  }

  // 5. Get adapter
  const adapter = getChannel(channel as ChannelType)
  if (!adapter) {
    await markPublicationFailed(supabase, businessId, publicationId, {
      code: 'ADAPTER_NOT_REGISTERED',
      message: `No adapter registered for channel "${channel}".`,
      retryable: false,
    })
    return { publicationId, ok: false, error: `No adapter registered for channel "${channel}".` }
  }

  // 6. Fetch outbound credential from Vault
  const secret = await getChannelOutboundSecret(
    supabase as any,
    publication.channel_connection_id,
  )

  // 7. Build outbound message
  const outboundMessage: OutboundMessage = {
    id: publicationId,
    channel: channel as ChannelType,
    conversationId: '', // Marketing has no conversation
    externalConversationId: null,
    text: content.body,
    direction: 'outbound',
    metadata: {
      marketing: true,
      campaignId: publication.campaign_id,
      contentId: publication.content_id,
      subject: content.subject,
    },
  }

  // 8. Send via adapter
  try {
    const result = await adapter.sendMessage(outboundMessage, secret)

    if (result.ok) {
      await markPublicationSent(supabase, businessId, publicationId, result.providerMessageId)
      return {
        publicationId,
        ok: true,
        providerMessageId: result.providerMessageId,
      }
    } else {
      const failure = {
        code: 'PROVIDER_SEND_FAILED',
        message: result.error ?? 'Provider returned failure.',
        retryable: attempt < PUBLICATION_MAX_ATTEMPTS,
      }
      await markPublicationFailed(supabase, businessId, publicationId, failure)
      return { publicationId, ok: false, error: failure.message }
    }
  } catch (error) {
    const failure = {
      code: 'ADAPTER_ERROR',
      message: error instanceof Error ? error.message : 'Unknown adapter error.',
      retryable: attempt < PUBLICATION_MAX_ATTEMPTS,
    }
    await markPublicationFailed(supabase, businessId, publicationId, failure)
    return { publicationId, ok: false, error: failure.message }
  }
}

// ---------------------------------------------------------------------------
// Batch processing entry point
// ---------------------------------------------------------------------------

export interface ProcessPublicationsResult {
  processed: number
  sent: number
  failed: number
  results: PublishResult[]
}

/**
 * Claim and process a batch of publications. Called by the cron scheduler.
 */
export async function processPendingPublications(
  supabase: any,
  businessId: string,
): Promise<ProcessPublicationsResult> {
  if (!(await isBusinessAvailable(supabase, businessId))) {
    return { processed: 0, sent: 0, failed: 0, results: [] }
  }

  const claimed = await claimPublicationBatch(supabase, businessId)

  if (claimed.length === 0) {
    return { processed: 0, sent: 0, failed: 0, results: [] }
  }

  const results: PublishResult[] = []
  let sent = 0
  let failed = 0

  for (const publication of claimed) {
    const result = await processClaimedPublication(supabase, businessId, publication)
    results.push(result)
    if (result.ok) sent++
    else failed++
  }

  return {
    processed: claimed.length,
    sent,
    failed,
    results,
  }
}

/**
 * Enqueue a single publication record.
 */
export async function enqueuePublication(
  supabase: any,
  businessId: string,
  contentId: string,
  campaignId: string,
  channel: MarketingChannel,
  channelConnectionId: string | null,
  idempotencyKey: string,
): Promise<string> {
  assertPublishableChannel(channel)

  const { data, error } = await supabase
    .from('marketing_publications')
    .insert({
      business_id: businessId,
      content_id: contentId,
      campaign_id: campaignId,
      channel,
      channel_connection_id: channelConnectionId,
      status: 'queued',
      idempotency_key: idempotencyKey,
    })
    .select('id')
    .single()

  if (error) {
    // Unique constraint violation = idempotency conflict
    if (error.code === '23505') {
      throw new PublicationClaimError('Publication already queued for this content and channel.')
    }
    throw new PublicationSendError(`Failed to enqueue publication: ${error.message}`)
  }

  return data.id
}
