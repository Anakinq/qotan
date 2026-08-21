/**
 * Channel AI queue (Phase 4.4C).
 *
 * There is deliberately NO queue table: each channel_messages row IS the work
 * unit. Claiming is a compare-and-swap UPDATE (`ai_status` NULL ->
 * 'processing') scoped by business_id, so concurrent webhook deliveries or
 * retries can never process one message twice:
 *
 *   eligible rows        fresh (ai_status IS NULL) OR stale-processing past the
 *                        claim TTL OR failed-but-retryable past the retry delay
 *   completed rows       never re-claimed
 *   failed rows          re-claimed only while retryable AND below max attempts
 *
 * The read-then-CAS pattern keeps the common path a single index scan plus one
 * row update. Every write is business-scoped, and status transitions out of
 * 'processing' are also CAS-guarded, so a slow worker can never overwrite a
 * completed/failed terminal state it no longer owns.
 */

import { logger } from '@/lib/logger'

import { CHANNEL_AUDIT_EVENTS, logChannelEvent } from '@/lib/channels/audit'
import type { ChannelDb, ChannelType } from '@/lib/channels/types'

export const DEFAULT_CHANNEL_AI_CLAIM_TTL_MS = 5 * 60 * 1000
export const DEFAULT_CHANNEL_AI_RETRY_DELAY_MS = 30 * 1000
export const DEFAULT_CHANNEL_AI_MAX_ATTEMPTS = 3
export const DEFAULT_CHANNEL_AI_BATCH_SIZE = 5

/** A channel_messages row as the queue sees it (loosely typed on purpose). */
export type ChannelAiMessageRow = Record<string, unknown>

export interface ChannelAiQueueOptions {
  now?: Date
  claimTtlMs?: number
  retryDelayMs?: number
  maxAttempts?: number
  limit?: number
}

interface ChannelAiQueueConfig {
  claimTtlMs: number
  retryDelayMs: number
  maxAttempts: number
}

export type ChannelAiStatus = 'processing' | 'completed' | 'failed'

function resolveConfig(opts: ChannelAiQueueOptions): ChannelAiQueueConfig {
  return {
    claimTtlMs: opts.claimTtlMs ?? DEFAULT_CHANNEL_AI_CLAIM_TTL_MS,
    retryDelayMs: opts.retryDelayMs ?? DEFAULT_CHANNEL_AI_RETRY_DELAY_MS,
    maxAttempts: opts.maxAttempts ?? DEFAULT_CHANNEL_AI_MAX_ATTEMPTS,
  }
}

function isStaleProcessing(row: ChannelAiMessageRow, now: Date, config: ChannelAiQueueConfig): boolean {
  if (typeof row.ai_claimed_at !== 'string') return false
  return now.getTime() - new Date(row.ai_claimed_at).getTime() >= config.claimTtlMs
}

function isRetryableFailed(row: ChannelAiMessageRow, now: Date, config: ChannelAiQueueConfig): boolean {
  const error = row.ai_error as { retryable?: boolean } | null | undefined
  if (!error || error.retryable !== true) return false
  if (typeof row.ai_attempt_count !== 'number' || row.ai_attempt_count >= config.maxAttempts) return false
  if (typeof row.ai_claimed_at !== 'string') return false
  return now.getTime() - new Date(row.ai_claimed_at).getTime() >= config.retryDelayMs
}

function isEligible(row: ChannelAiMessageRow, now: Date, config: ChannelAiQueueConfig): boolean {
  const status = row.ai_status as ChannelAiStatus | null
  if (status === null || status === undefined) return true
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
  config: ChannelAiQueueConfig,
  limit: number,
): Promise<ChannelAiMessageRow[]> {
  const staleCutoff = new Date(now.getTime() - config.claimTtlMs).toISOString()
  const retryCutoff = new Date(now.getTime() - config.retryDelayMs).toISOString()

  const base = () =>
    admin
      .from('channel_messages')
      .select('*')
      .eq('business_id', businessId)
      .eq('direction', 'inbound')
      .eq('message_type', 'text')
      .order('created_at', { ascending: true })
      .limit(limit)

  const results = await Promise.all([
    base().is('ai_status', null),
    base().eq('ai_status', 'processing').lt('ai_claimed_at', staleCutoff),
    base().eq('ai_status', 'failed').lt('ai_attempt_count', config.maxAttempts).lt('ai_claimed_at', retryCutoff),
  ])

  const seen = new Set<string>()
  const merged: ChannelAiMessageRow[] = []
  for (const result of results) {
    if (result.error) {
      logger.error('Channel AI pending select failed', { businessId, error: result.error.message })
      throw result.error
    }
    for (const row of (result.data as ChannelAiMessageRow[] | null) ?? []) {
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

  // Belt-and-suspenders: drop any row that is no longer eligible per the fresh
  // snapshot (e.g. a failed row whose attempt count raced past max attempts).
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
  candidate: ChannelAiMessageRow,
  now: Date,
  config: ChannelAiQueueConfig,
): Promise<ChannelAiMessageRow | null> {
  const status = candidate.ai_status as ChannelAiStatus | null
  const attemptCount = typeof candidate.ai_attempt_count === 'number' ? candidate.ai_attempt_count : 0
  const staleCutoff = new Date(now.getTime() - config.claimTtlMs).toISOString()
  const retryCutoff = new Date(now.getTime() - config.retryDelayMs).toISOString()

  let query = admin
    .from('channel_messages')
    .update({
      ai_status: 'processing',
      ai_claimed_at: now.toISOString(),
      ai_attempt_count: attemptCount + 1,
    })
    .eq('business_id', businessId)
    .eq('id', candidate.id)

  let claimType: 'fresh' | 'stale' | 'retry' = 'fresh'

  if (status === null || status === undefined) {
    query = query.is('ai_status', null)
    claimType = 'fresh'
  } else if (status === 'processing') {
    if (!isStaleProcessing(candidate, now, config)) return null
    query = query.eq('ai_status', 'processing').lt('ai_claimed_at', staleCutoff)
    claimType = 'stale'
  } else if (status === 'failed') {
    if (!isRetryableFailed(candidate, now, config)) return null
    query = query.eq('ai_status', 'failed').lt('ai_attempt_count', config.maxAttempts).lt('ai_claimed_at', retryCutoff)
    claimType = 'retry'
  } else {
    return null
  }

  const { data, error } = await query.select('*').maybeSingle()
  if (error) {
    logger.error('Channel AI claim failed', { businessId, messageId: candidate.id, error: error.message })
    throw error
  }

  const claimed = (data as ChannelAiMessageRow | null) ?? null
  if (claimed) {
    const channel = (candidate.channel as ChannelType) ?? 'web'
    const isRetry = claimType === 'retry' || claimType === 'stale'
    await logChannelEvent(admin, {
      businessId,
      channel,
      action: isRetry ? CHANNEL_AUDIT_EVENTS.inboundRetry : CHANNEL_AUDIT_EVENTS.inboundClaimed,
      metadata: { messageId: claimed.id, attempt: attemptCount + 1, claimType },
    })

    // Check for exhaustion
    const nextAttempt = attemptCount + 1
    const maxAttempts = config.maxAttempts
    if (isRetry && nextAttempt >= maxAttempts) {
      await logChannelEvent(admin, {
        businessId,
        channel,
        action: CHANNEL_AUDIT_EVENTS.inboundExhausted,
        metadata: { messageId: claimed.id, attempt: nextAttempt, maxAttempts },
      })
    }
  }

  return claimed
}

/**
 * Claim a single message by id, or null when it is not claimable (already
 * claimed, completed, or not retryable yet).
 */
export async function claimChannelMessageForAi(
  admin: ChannelDb,
  businessId: string,
  messageId: string,
  opts: ChannelAiQueueOptions = {},
): Promise<ChannelAiMessageRow | null> {
  const now = opts.now ?? new Date()
  const config = resolveConfig(opts)

  const row = await admin
    .from('channel_messages')
    .select('*')
    .eq('business_id', businessId)
    .eq('id', messageId)
    .maybeSingle()

  if (row.error) {
    logger.error('Channel AI claim lookup failed', { businessId, messageId, error: row.error.message })
    throw row.error
  }
  if (!row.data) return null

  return claimRow(admin, businessId, row.data as ChannelAiMessageRow, now, config)
}

/**
 * Claim a bounded batch of eligible messages, oldest first. Returns only the
 * rows actually claimed (losers of the CAS race are excluded).
 */
export async function claimChannelAiBatch(
  admin: ChannelDb,
  businessId: string,
  opts: ChannelAiQueueOptions = {},
): Promise<ChannelAiMessageRow[]> {
  const now = opts.now ?? new Date()
  const config = resolveConfig(opts)
  const limit = opts.limit ?? DEFAULT_CHANNEL_AI_BATCH_SIZE

  const candidates = await selectEligible(admin, businessId, now, config, limit)
  const claimed: ChannelAiMessageRow[] = []
  for (const candidate of candidates) {
    if (claimed.length >= limit) break
    const row = await claimRow(admin, businessId, candidate, now, config)
    if (row) claimed.push(row)
  }
  return claimed
}

/** Terminal success: link the transcript ids. CAS-guarded on 'processing'. */
export async function markChannelAiCompleted(
  admin: ChannelDb,
  businessId: string,
  messageId: string,
  input: { userMessageId: string; assistantMessageId: string },
): Promise<void> {
  const { error } = await admin
    .from('channel_messages')
    .update({
      ai_status: 'completed',
      ai_user_message_id: input.userMessageId,
      ai_assistant_message_id: input.assistantMessageId,
    })
    .eq('business_id', businessId)
    .eq('id', messageId)
    .eq('ai_status', 'processing')

  if (error) {
    logger.error('Channel AI completion write failed', { businessId, messageId, error: error.message })
    throw error
  }
}

/** Terminal failure: record a safe, structured error. CAS-guarded on 'processing'. */
export async function markChannelAiFailed(
  admin: ChannelDb,
  businessId: string,
  messageId: string,
  input: { code: string; message: string; retryable: boolean; attempt: number },
): Promise<void> {
  const { error } = await admin
    .from('channel_messages')
    .update({
      ai_status: 'failed',
      ai_error: { code: input.code, message: input.message, retryable: input.retryable, attempt: input.attempt },
    })
    .eq('business_id', businessId)
    .eq('id', messageId)
    .eq('ai_status', 'processing')

  if (error) {
    logger.error('Channel AI failure write failed', { businessId, messageId, error: error.message })
    throw error
  }
}
