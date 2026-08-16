/**
 * Channel outbound queue (Phase 4.4D).
 *
 * `channel_outbound_messages` rows ARE the work units (one row per assistant
 * reply to an inbound channel message). Claiming is a compare-and-swap UPDATE
 * (`status` 'queued' -> 'processing') scoped by business_id, exactly like the
 * 4.4C AI queue:
 *
 *   eligible rows        fresh 'queued' OR stale-'processing' past the claim
 *                        TTL OR failed-but-retryable past the retry delay
 *   sent rows            never re-claimed
 *   failed rows          re-claimed only while retryable AND below max attempts
 *
 * Enqueue is exactly-once: the DB UNIQUE (business_id, channel_message_id,
 * ai_message_id) rejects a second insert for the same assistant turn, which is
 * reported as 'duplicate' (and audited) rather than double-delivered.
 *
 * Every write is business-scoped and status transitions out of 'processing'
 * are CAS-guarded, so a slow worker can never overwrite a 'sent'/'failed'
 * terminal state it no longer owns.
 */

import { logger } from '@/lib/logger'

import { CHANNEL_AUDIT_EVENTS, logChannelEvent } from '@/lib/channels/audit'
import type { ChannelDb, ChannelType } from '@/lib/channels/types'

export const DEFAULT_CHANNEL_OUTBOUND_CLAIM_TTL_MS = 5 * 60 * 1000
export const DEFAULT_CHANNEL_OUTBOUND_RETRY_DELAY_MS = 30 * 1000
export const DEFAULT_CHANNEL_OUTBOUND_MAX_ATTEMPTS = 3
export const DEFAULT_CHANNEL_OUTBOUND_BATCH_SIZE = 5

/** A channel_outbound_messages row as the queue sees it (loosely typed on purpose). */
export type ChannelOutboundMessageRow = Record<string, unknown>

export type ChannelOutboundStatus = 'queued' | 'processing' | 'sent' | 'failed'

export interface ChannelOutboundQueueOptions {
  now?: Date
  claimTtlMs?: number
  retryDelayMs?: number
  maxAttempts?: number
  limit?: number
}

interface ChannelOutboundQueueConfig {
  claimTtlMs: number
  retryDelayMs: number
  maxAttempts: number
}

export interface ChannelOutboundEnqueueInput {
  businessId: string
  channelConnectionId: string
  channel: ChannelType
  /** Qotan channel_identity id of the recipient (server-derived). */
  channelIdentityId: string
  /** Qotan ai_conversation id this reply belongs to. */
  conversationId: string
  /** The inbound channel message that triggered the reply. */
  channelMessageId: string
  /** The assistant ai_message being delivered. */
  aiMessageId: string
  messageType: 'text'
  text: string
}

export type ChannelOutboundEnqueueResult =
  | { status: 'queued'; outboundMessageId: string }
  | { status: 'duplicate'; outboundMessageId: string }
  | { status: 'skipped'; outboundMessageId: null }

/** Who authored an outbound message: the AI assistant or a business operator (4.4G inbox). */
export type ChannelOutboundSource = 'assistant' | 'operator'

function resolveConfig(opts: ChannelOutboundQueueOptions): ChannelOutboundQueueConfig {
  return {
    claimTtlMs: opts.claimTtlMs ?? DEFAULT_CHANNEL_OUTBOUND_CLAIM_TTL_MS,
    retryDelayMs: opts.retryDelayMs ?? DEFAULT_CHANNEL_OUTBOUND_RETRY_DELAY_MS,
    maxAttempts: opts.maxAttempts ?? DEFAULT_CHANNEL_OUTBOUND_MAX_ATTEMPTS,
  }
}

function isStaleProcessing(row: ChannelOutboundMessageRow, now: Date, config: ChannelOutboundQueueConfig): boolean {
  if (typeof row.claimed_at !== 'string') return false
  return now.getTime() - new Date(row.claimed_at).getTime() >= config.claimTtlMs
}

function isRetryableFailed(row: ChannelOutboundMessageRow, now: Date, config: ChannelOutboundQueueConfig): boolean {
  const error = row.last_error as { retryable?: boolean } | null | undefined
  if (!error || error.retryable !== true) return false
  if (typeof row.attempt_count !== 'number' || row.attempt_count >= config.maxAttempts) return false
  if (typeof row.claimed_at !== 'string') return false
  return now.getTime() - new Date(row.claimed_at).getTime() >= config.retryDelayMs
}

function isEligible(row: ChannelOutboundMessageRow, now: Date, config: ChannelOutboundQueueConfig): boolean {
  const status = row.status as ChannelOutboundStatus | undefined
  if (status === 'queued' || status === undefined) return true
  if (status === 'processing') return isStaleProcessing(row, now, config)
  if (status === 'failed') return isRetryableFailed(row, now, config)
  return false
}

/**
 * Select a bounded batch of eligible rows, oldest first, deduped. Each query is
 * business-scoped; the merge intentionally prefers the in-memory snapshot so
 * the subsequent CAS updates are cheap.
 */
async function selectEligible(
  admin: ChannelDb,
  businessId: string,
  now: Date,
  config: ChannelOutboundQueueConfig,
  limit: number,
): Promise<ChannelOutboundMessageRow[]> {
  const staleCutoff = new Date(now.getTime() - config.claimTtlMs).toISOString()
  const retryCutoff = new Date(now.getTime() - config.retryDelayMs).toISOString()

  const base = () =>
    admin
      .from('channel_outbound_messages')
      .select('*')
      .eq('business_id', businessId)
      .order('created_at', { ascending: true })
      .limit(limit)

  const results = await Promise.all([
    base().eq('status', 'queued'),
    base().eq('status', 'processing').lt('claimed_at', staleCutoff),
    base().eq('status', 'failed').lt('attempt_count', config.maxAttempts).lt('claimed_at', retryCutoff),
  ])

  const seen = new Set<string>()
  const merged: ChannelOutboundMessageRow[] = []
  for (const result of results) {
    if (result.error) {
      logger.error('Channel outbound pending select failed', { businessId, error: result.error.message })
      throw result.error
    }
    for (const row of (result.data as ChannelOutboundMessageRow[] | null) ?? []) {
      if (row && typeof row.id === 'string' && !seen.has(row.id)) {
        seen.add(row.id)
        merged.push(row)
      }
    }
  }

  merged.sort((a, b) => {
    const at = String(a.created_at ?? '')
    const bt = String(b.created_at ?? '')
    if (at === bt) return 0
    return at < bt ? -1 : 1
  })

  return merged.filter((row) => isEligible(row, now, config)).slice(0, limit)
}

/**
 * Compare-and-swap claim. The predicate re-checks the current status so the
 * first claimant wins and everyone else gets null. Also stamps the lease and
 * bumps the attempt counter in the same atomic statement.
 */
async function claimRow(
  admin: ChannelDb,
  businessId: string,
  candidate: ChannelOutboundMessageRow,
  now: Date,
  config: ChannelOutboundQueueConfig,
): Promise<ChannelOutboundMessageRow | null> {
  const status = candidate.status as ChannelOutboundStatus | undefined
  const attemptCount = typeof candidate.attempt_count === 'number' ? candidate.attempt_count : 0
  const staleCutoff = new Date(now.getTime() - config.claimTtlMs).toISOString()
  const retryCutoff = new Date(now.getTime() - config.retryDelayMs).toISOString()

  let query = admin
    .from('channel_outbound_messages')
    .update({
      status: 'processing',
      claimed_at: now.toISOString(),
      attempt_count: attemptCount + 1,
    })
    .eq('business_id', businessId)
    .eq('id', candidate.id)

  if (status === 'queued' || status === undefined) {
    query = query.eq('status', 'queued')
  } else if (status === 'processing') {
    if (!isStaleProcessing(candidate, now, config)) return null
    query = query.eq('status', 'processing').lt('claimed_at', staleCutoff)
  } else if (status === 'failed') {
    if (!isRetryableFailed(candidate, now, config)) return null
    query = query.eq('status', 'failed').lt('attempt_count', config.maxAttempts).lt('claimed_at', retryCutoff)
  } else {
    return null
  }

  const { data, error } = await query.select('*').maybeSingle()
  if (error) {
    logger.error('Channel outbound claim failed', { businessId, messageId: candidate.id, error: error.message })
    throw error
  }
  return (data as ChannelOutboundMessageRow | null) ?? null
}

/**
 * Server-side recipient resolution used by BOTH enqueue paths (assistant
 * replies and 4.4G operator sends). The recipient is ALWAYS read from
 * channel_identities.external_user_id — never supplied by the caller — and the
 * identity must belong to the business. Returns null when there is nothing to
 * deliver to.
 */
async function resolveExternalRecipient(
  admin: ChannelDb,
  businessId: string,
  channelIdentityId: string,
): Promise<string | null> {
  const identity = await admin
    .from('channel_identities')
    .select('external_user_id')
    .eq('business_id', businessId)
    .eq('id', channelIdentityId)
    .maybeSingle()

  if (identity.error) {
    logger.error('Channel outbound identity lookup failed', {
      businessId,
      channelIdentityId,
      error: identity.error.message,
    })
    throw identity.error
  }
  if (!identity.data) {
    logger.warn('Channel outbound enqueue skipped: recipient identity not found', {
      businessId,
      channelIdentityId,
    })
    return null
  }
  const externalRecipientId = (identity.data as { external_user_id: string }).external_user_id
  if (!externalRecipientId) {
    logger.warn('Channel outbound enqueue skipped: recipient identity has no external id', {
      businessId,
      channelIdentityId,
    })
    return null
  }
  return externalRecipientId
}

/**
 * Enqueue one outbound message. Exactly-once: a concurrent enqueue for the
 * same (business, channel_message_id, ai_message_id) reports 'duplicate' and
 * is audited instead of double-delivering. The recipient is ALWAYS read
 * server-side from channel_identities.external_user_id — the AI never supplies
 * a recipient. If the identity is missing the turn is skipped rather than
 * fabricated. The audit is fail-open like all channel audit writes.
 */
export async function enqueueChannelOutbound(
  admin: ChannelDb,
  input: ChannelOutboundEnqueueInput,
): Promise<ChannelOutboundEnqueueResult> {
  const externalRecipientId = await resolveExternalRecipient(admin, input.businessId, input.channelIdentityId)
  if (externalRecipientId === null) return { status: 'skipped', outboundMessageId: null }

  const inserted = await admin
    .from('channel_outbound_messages')
    .insert({
      business_id: input.businessId,
      channel_connection_id: input.channelConnectionId,
      channel: input.channel,
      channel_identity_id: input.channelIdentityId,
      conversation_id: input.conversationId,
      channel_message_id: input.channelMessageId,
      ai_message_id: input.aiMessageId,
      external_recipient_id: externalRecipientId,
      message_type: input.messageType,
      text: input.text,
      status: 'queued',
      attempt_count: 0,
    })
    .select('id')
    .maybeSingle()

  if ((inserted.error as { code?: string } | null)?.code === '23505') {
    const existing = await admin
      .from('channel_outbound_messages')
      .select('id')
      .eq('business_id', input.businessId)
      .eq('channel_message_id', input.channelMessageId)
      .eq('ai_message_id', input.aiMessageId)
      .maybeSingle()
    if (existing.error || !existing.data) {
      logger.error('Channel outbound duplicate lookup failed', {
        businessId: input.businessId,
        channel: input.channel,
        error: existing.error?.message,
      })
      throw existing.error ?? new Error('Unable to locate existing outbound message.')
    }
    const outboundMessageId = existing.data.id as string
    await logChannelEvent(admin, {
      businessId: input.businessId,
      channel: input.channel,
      action: CHANNEL_AUDIT_EVENTS.outboundDuplicate,
      metadata: { outboundMessageId, conversationId: input.conversationId },
    })
    return { status: 'duplicate', outboundMessageId }
  }

  if (inserted.error || !inserted.data) {
    logger.error('Channel outbound insert failed', {
      businessId: input.businessId,
      channel: input.channel,
      error: inserted.error?.message,
    })
    throw inserted.error ?? new Error('Unable to persist outbound message.')
  }

  const outboundMessageId = inserted.data.id as string
  await logChannelEvent(admin, {
    businessId: input.businessId,
    channel: input.channel,
    action: CHANNEL_AUDIT_EVENTS.outboundQueued,
    metadata: { outboundMessageId, conversationId: input.conversationId },
  })
  return { status: 'queued', outboundMessageId }
}

/**
 * Operator-sourced enqueue (Phase 4.4G unified inbox). Shares the SAME
 * channel_outbound_messages queue, claim protocol and bridge delivery as
 * assistant replies — there is deliberately no second outbound implementation.
 *
 * Differences from enqueueChannelOutbound:
 *   * source = 'operator' and ai_message_id / channel_message_id are NULL
 *     (an operator message is not an assistant turn; the bridge skips only the
 *     assistant-transcript check for operator rows, keeping every other
 *     fail-closed guarantee).
 *   * exactly-once is keyed by the caller-supplied client_message_id via the
 *     partial UNIQUE index (business_id, conversation_id, client_message_id)
 *     WHERE source = 'operator', so a retried send reports 'duplicate' instead
 *     of double-delivering.
 */
export interface ChannelOutboundOperatorEnqueueInput {
  businessId: string
  channelConnectionId: string
  channel: ChannelType
  /** Qotan channel_identity id of the recipient (server-derived). */
  channelIdentityId: string
  /** Qotan ai_conversation id this reply belongs to. */
  conversationId: string
  /** Client-generated idempotency key (uuid), unique per send intent. */
  clientMessageId: string
  messageType: 'text'
  text: string
}

export async function enqueueOperatorChannelOutbound(
  admin: ChannelDb,
  input: ChannelOutboundOperatorEnqueueInput,
): Promise<ChannelOutboundEnqueueResult> {
  const externalRecipientId = await resolveExternalRecipient(admin, input.businessId, input.channelIdentityId)
  if (externalRecipientId === null) return { status: 'skipped', outboundMessageId: null }

  const inserted = await admin
    .from('channel_outbound_messages')
    .insert({
      business_id: input.businessId,
      channel_connection_id: input.channelConnectionId,
      channel: input.channel,
      channel_identity_id: input.channelIdentityId,
      conversation_id: input.conversationId,
      channel_message_id: null,
      ai_message_id: null,
      external_recipient_id: externalRecipientId,
      source: 'operator',
      client_message_id: input.clientMessageId,
      message_type: input.messageType,
      text: input.text,
      status: 'queued',
      attempt_count: 0,
    })
    .select('id')
    .maybeSingle()

  if ((inserted.error as { code?: string } | null)?.code === '23505') {
    const existing = await admin
      .from('channel_outbound_messages')
      .select('id')
      .eq('business_id', input.businessId)
      .eq('conversation_id', input.conversationId)
      .eq('client_message_id', input.clientMessageId)
      .eq('source', 'operator')
      .maybeSingle()
    if (existing.error || !existing.data) {
      logger.error('Channel outbound operator duplicate lookup failed', {
        businessId: input.businessId,
        channel: input.channel,
        error: existing.error?.message,
      })
      throw existing.error ?? new Error('Unable to locate existing outbound message.')
    }
    const outboundMessageId = existing.data.id as string
    await logChannelEvent(admin, {
      businessId: input.businessId,
      channel: input.channel,
      action: CHANNEL_AUDIT_EVENTS.outboundDuplicate,
      metadata: { outboundMessageId, conversationId: input.conversationId, source: 'operator' },
    })
    return { status: 'duplicate', outboundMessageId }
  }

  if (inserted.error || !inserted.data) {
    logger.error('Channel outbound operator insert failed', {
      businessId: input.businessId,
      channel: input.channel,
      error: inserted.error?.message,
    })
    throw inserted.error ?? new Error('Unable to persist outbound message.')
  }

  const outboundMessageId = inserted.data.id as string
  await logChannelEvent(admin, {
    businessId: input.businessId,
    channel: input.channel,
    action: CHANNEL_AUDIT_EVENTS.outboundQueued,
    metadata: { outboundMessageId, conversationId: input.conversationId, source: 'operator' },
  })
  return { status: 'queued', outboundMessageId }
}

/**
 * Claim a single outbound row by id, or null when it is not claimable (already
 * claimed, sent, or not retryable yet).
 */
export async function claimChannelOutboundById(
  admin: ChannelDb,
  businessId: string,
  outboundMessageId: string,
  opts: ChannelOutboundQueueOptions = {},
): Promise<ChannelOutboundMessageRow | null> {
  const now = opts.now ?? new Date()
  const config = resolveConfig(opts)

  const row = await admin
    .from('channel_outbound_messages')
    .select('*')
    .eq('business_id', businessId)
    .eq('id', outboundMessageId)
    .maybeSingle()

  if (row.error) {
    logger.error('Channel outbound claim lookup failed', { businessId, outboundMessageId, error: row.error.message })
    throw row.error
  }
  if (!row.data) return null

  return claimRow(admin, businessId, row.data as ChannelOutboundMessageRow, now, config)
}

/**
 * Claim a bounded batch of eligible outbound rows, oldest first. Returns only
 * the rows actually claimed (losers of the CAS race are excluded).
 */
export async function claimChannelOutboundBatch(
  admin: ChannelDb,
  businessId: string,
  opts: ChannelOutboundQueueOptions = {},
): Promise<ChannelOutboundMessageRow[]> {
  const now = opts.now ?? new Date()
  const config = resolveConfig(opts)
  const limit = opts.limit ?? DEFAULT_CHANNEL_OUTBOUND_BATCH_SIZE

  const candidates = await selectEligible(admin, businessId, now, config, limit)
  const claimed: ChannelOutboundMessageRow[] = []
  for (const candidate of candidates) {
    if (claimed.length >= limit) break
    const row = await claimRow(admin, businessId, candidate, now, config)
    if (row) claimed.push(row)
  }
  return claimed
}

/** Terminal success: record the provider message id. CAS-guarded on 'processing'. */
export async function markChannelOutboundSent(
  admin: ChannelDb,
  businessId: string,
  outboundMessageId: string,
  input: { externalMessageId?: string | null; now?: Date },
): Promise<void> {
  const { error } = await admin
    .from('channel_outbound_messages')
    .update({
      status: 'sent',
      sent_at: (input.now ?? new Date()).toISOString(),
      external_message_id: input.externalMessageId ?? null,
      claimed_at: null,
      last_error: null,
    })
    .eq('business_id', businessId)
    .eq('id', outboundMessageId)
    .eq('status', 'processing')

  if (error) {
    logger.error('Channel outbound completion write failed', { businessId, outboundMessageId, error: error.message })
    throw error
  }
}

/** Terminal failure: record a safe, structured error. CAS-guarded on 'processing'. */
export async function markChannelOutboundFailed(
  admin: ChannelDb,
  businessId: string,
  outboundMessageId: string,
  input: { code: string; message: string; retryable: boolean; attempt: number; now?: Date },
): Promise<void> {
  const { error } = await admin
    .from('channel_outbound_messages')
    .update({
      status: 'failed',
      failed_at: (input.now ?? new Date()).toISOString(),
      last_error: { code: input.code, message: input.message, retryable: input.retryable, attempt: input.attempt },
    })
    .eq('business_id', businessId)
    .eq('id', outboundMessageId)
    .eq('status', 'processing')

  if (error) {
    logger.error('Channel outbound failure write failed', { businessId, outboundMessageId, error: error.message })
    throw error
  }
}
