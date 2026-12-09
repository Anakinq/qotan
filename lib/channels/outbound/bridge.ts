/**
 * Channel outbound bridge (Phase 4.4D).
 *
 * Connects a claimed channel_outbound_messages row to the provider adapter's
 * `sendMessage`. It owns the server-side guarantees of delivery:
 *
 *   * the connection is re-verified as enabled and owned by the business
 *   * the recipient identity still exists AND still resolves to the SAME
 *     external_user_id that was captured at enqueue time — a re-pointed
 *     identity means the reply is never delivered to a stale recipient
 *   * the assistant ai_message row still exists, in this business AND this
 *     conversation, so only a genuine 4.4C assistant output is ever delivered
 *   * the outbound credential comes from Vault via get_channel_outbound_secret
 *     (service-role only) and never appears in rows, audit, logs or errors
 *   * provider account config (WhatsApp phone number id, Meta page/IG id) is
 *     passed as metadata by the bridge — the AI never supplies recipient,
 *     channel, connection, business or account fields
 *
 * Results: 'sent' | 'failed' | 'skipped' | 'not_claimed'. 'not_claimed' means
 * another worker won the CAS. Per-row failures never throw — they are recorded
 * on the row (retryable or terminal) and audited.
 */

import { logger } from '@/lib/logger'
import { isBusinessAvailable } from '@/lib/auth/tenant'

import { CHANNEL_AUDIT_EVENTS, logChannelEvent } from '@/lib/channels/audit'
import { getChannel } from '@/lib/channels/registry'
import { getChannelOutboundSecret } from '@/lib/channels/secrets'
import type { ChannelDb, ChannelType, OutboundMessage } from '@/lib/channels/types'
import { ChannelOutboundError, type OutboundErrorCode } from './errors'

import {
  claimChannelOutboundBatch,
  claimChannelOutboundById,
  DEFAULT_CHANNEL_OUTBOUND_BATCH_SIZE,
  DEFAULT_CHANNEL_OUTBOUND_MAX_ATTEMPTS,
  markChannelOutboundFailed,
  markChannelOutboundSent,
  type ChannelOutboundMessageRow,
  type ChannelOutboundQueueOptions,
} from './queue'

export interface ChannelOutboundBridgeOptions extends ChannelOutboundQueueOptions {}

export type ChannelOutboundProcessStatus = 'sent' | 'failed' | 'skipped' | 'not_claimed'

export interface ChannelOutboundProcessError {
  code: string
  message: string
  retryable: boolean
  attempt: number
}

export interface ChannelOutboundProcessResult {
  outboundMessageId: string
  status: ChannelOutboundProcessStatus
  providerMessageId?: string | null
  error?: ChannelOutboundProcessError | null
}

interface ChannelOutboundFailure {
  code: OutboundErrorCode
  message: string
  retryable: boolean
}

function classifyOutboundFailure(error: unknown): ChannelOutboundFailure {
  if (error instanceof ChannelOutboundError) {
    return { code: error.code, message: error.message, retryable: error.retryable }
  }
  return { code: 'OUTBOUND_DELIVERY_FAILED', message: 'Outbound delivery failed.', retryable: false }
}

async function failClaimed(
  admin: ChannelDb,
  businessId: string,
  row: ChannelOutboundMessageRow,
  channel: ChannelType,
  attempt: number,
  failure: ChannelOutboundFailure,
  action: 'failed' | 'skipped',
): Promise<ChannelOutboundProcessResult> {
  const outboundMessageId = String(row.id)
  const source = row.source === 'operator' ? 'operator' : 'assistant'
  try {
    await markChannelOutboundFailed(admin, businessId, outboundMessageId, { ...failure, attempt })
    await logChannelEvent(admin, {
      businessId,
      channel,
      action: action === 'skipped' ? CHANNEL_AUDIT_EVENTS.outboundSkipped : CHANNEL_AUDIT_EVENTS.outboundFailed,
      metadata: { outboundMessageId, conversationId: row.conversation_id ?? null, code: failure.code, attempt, source },
    })
  } catch (bookkeepingError) {
    logger.error('Channel outbound failure bookkeeping failed', {
      businessId,
      outboundMessageId,
      error: bookkeepingError instanceof Error ? bookkeepingError.message : 'Unknown error',
    })
  }
  return { outboundMessageId, status: action, error: { ...failure, attempt } }
}

/** Record a delivery failure: mark the row failed and audit (both fail-open). */
async function recordDeliveryFailure(
  admin: ChannelDb,
  businessId: string,
  row: ChannelOutboundMessageRow,
  channel: ChannelType,
  attempt: number,
  failure: ChannelOutboundFailure,
): Promise<ChannelOutboundProcessResult> {
  const outboundMessageId = String(row.id)
  const source = row.source === 'operator' ? 'operator' : 'assistant'

  // Check if we've exhausted retries
  const maxAttempts = DEFAULT_CHANNEL_OUTBOUND_MAX_ATTEMPTS
  const isExhausted = attempt >= maxAttempts

  const finalFailure = isExhausted
    ? { ...failure, code: 'OUTBOUND_EXHAUSTED' as OutboundErrorCode, retryable: false }
    : failure

  try {
    await markChannelOutboundFailed(admin, businessId, outboundMessageId, { ...finalFailure, attempt })
    await logChannelEvent(admin, {
      businessId,
      channel,
      action: CHANNEL_AUDIT_EVENTS.outboundFailed,
      metadata: { outboundMessageId, conversationId: row.conversation_id ?? null, code: finalFailure.code, retryable: finalFailure.retryable, attempt, source, exhausted: isExhausted },
    })
  } catch (bookkeepingError) {
    logger.error('Channel outbound failure bookkeeping failed', {
      businessId,
      outboundMessageId,
      error: bookkeepingError instanceof Error ? bookkeepingError.message : 'Unknown error',
    })
  }
  return { outboundMessageId, status: 'failed', error: { ...finalFailure, attempt } }
}

/** Envelope the row as an OutboundMessage, with server-controlled metadata. */
function buildOutboundMessage(row: ChannelOutboundMessageRow, accountId: string | null): OutboundMessage {
  const metadata: Record<string, unknown> = {}
  if (accountId) {
    metadata.outbound = { accountId }
  }
  return {
    id: String(row.id),
    channel: (row.channel as ChannelType) ?? 'web',
    conversationId: String(row.conversation_id ?? ''),
    channelIdentityId: (row.channel_identity_id as string | null) ?? null,
    externalConversationId: (row.external_recipient_id as string | null) ?? null,
    text: String(row.text ?? ''),
    direction: 'outbound',
    metadata,
  }
}

async function processClaimedOutbound(
  admin: ChannelDb,
  businessId: string,
  row: ChannelOutboundMessageRow,
): Promise<ChannelOutboundProcessResult> {
  const outboundMessageId = String(row.id)
  const channel = (row.channel as ChannelType) ?? 'web'
  const attempt = typeof row.attempt_count === 'number' ? row.attempt_count : 1
  const aiMessageId = (row.ai_message_id as string | null) ?? null
  const conversationId = (row.conversation_id as string | null) ?? null
  const connectionId = (row.channel_connection_id as string | null) ?? null
  // Phase 4.4G: 'operator' rows are business-composed messages (no assistant
  // transcript link); 'assistant' rows must keep every 4.4C/4.4D integrity
  // guarantee. Defaults to 'assistant' for rows written before 014.
  const source = row.source === 'operator' ? 'operator' : 'assistant'

  if (!(await isBusinessAvailable(admin, businessId))) {
    return failClaimed(admin, businessId, row, channel, attempt, {
      code: 'BUSINESS_UNAVAILABLE',
      message: 'Business workspace is unavailable.',
      retryable: true,
    }, 'skipped')
  }

  if (!connectionId) {
    return failClaimed(admin, businessId, row, channel, attempt, {
      code: 'CHANNEL_CONNECTION_MISSING',
      message: 'Outbound message has no channel connection.',
      retryable: false,
    }, 'skipped')
  }

  if (!conversationId) {
    return failClaimed(admin, businessId, row, channel, attempt, {
      code: 'ASSISTANT_MESSAGE_MISSING',
      message: 'Outbound message is missing its conversation link.',
      retryable: false,
    }, 'skipped')
  }

  if (source === 'assistant' && !aiMessageId) {
    return failClaimed(admin, businessId, row, channel, attempt, {
      code: 'ASSISTANT_MESSAGE_MISSING',
      message: 'Outbound message is missing its assistant message link.',
      retryable: false,
    }, 'skipped')
  }

  // 1. Connection must exist, belong to the business, be enabled, and match the
  //    channel. A disabled connection never sends, never gets re-enabled here.
  const connection = await admin
    .from('channel_connections')
    .select('id, channel, enabled, status, outbound_enabled, external_account_id')
    .eq('business_id', businessId)
    .eq('id', connectionId)
    .maybeSingle()

  if (connection.error) {
    logger.error('Channel outbound connection lookup failed', { businessId, outboundMessageId, error: connection.error.message })
    throw connection.error
  }
  if (!connection.data) {
    return failClaimed(admin, businessId, row, channel, attempt, {
      code: 'CHANNEL_CONNECTION_NOT_FOUND',
      message: 'Channel connection not found.',
      retryable: false,
    }, 'skipped')
  }
  const connectionRow = connection.data as {
    channel: ChannelType
    enabled: boolean
    status: string
    outbound_enabled: boolean
    external_account_id: string | null
  }
  if (!connectionRow.enabled || connectionRow.channel !== channel) {
    return failClaimed(admin, businessId, row, channel, attempt, {
      code: 'CHANNEL_DISABLED',
      message: 'Channel connection is disabled.',
      retryable: false,
    }, 'skipped')
  }
  if (connectionRow.outbound_enabled === false) {
    return failClaimed(admin, businessId, row, channel, attempt, {
      code: 'CHANNEL_OUTBOUND_DISABLED',
      message: 'Outbound delivery is disabled for this channel.',
      retryable: false,
    }, 'skipped')
  }

  // 2. Recipient identity must exist and still resolve to the SAME external
  //    user id captured at enqueue time — never deliver to a stale recipient.
  const identity = await admin
    .from('channel_identities')
    .select('external_user_id')
    .eq('business_id', businessId)
    .eq('id', row.channel_identity_id)
    .maybeSingle()

  if (identity.error) {
    logger.error('Channel outbound identity lookup failed', { businessId, outboundMessageId, error: identity.error.message })
    throw identity.error
  }
  if (!identity.data) {
    return failClaimed(admin, businessId, row, channel, attempt, {
      code: 'IDENTITY_MISSING',
      message: 'Recipient channel identity not found.',
      retryable: false,
    }, 'skipped')
  }
  const externalUserId = (identity.data as { external_user_id: string }).external_user_id
  if (externalUserId !== row.external_recipient_id) {
    return failClaimed(admin, businessId, row, channel, attempt, {
      code: 'IDENTITY_MISMATCH',
      message: 'Recipient identity no longer matches the queued recipient.',
      retryable: false,
    }, 'skipped')
  }

  // 3. Assistant replies must still reference a genuine assistant ai_message in
  //    this business AND this conversation. Operator messages (4.4G) carry no
  //    transcript link, so this check is assistant-only by design.
  if (source === 'assistant') {
    const aiMessage = await admin
      .from('ai_messages')
      .select('id')
      .eq('business_id', businessId)
      .eq('id', aiMessageId)
      .eq('conversation_id', conversationId)
      .eq('role', 'assistant')
      .maybeSingle()

    if (aiMessage.error) {
      logger.error('Channel outbound ai message lookup failed', { businessId, outboundMessageId, error: aiMessage.error.message })
      throw aiMessage.error
    }
    if (!aiMessage.data) {
      return failClaimed(admin, businessId, row, channel, attempt, {
        code: 'ASSISTANT_MESSAGE_MISSING',
        message: 'Assistant message not found for this conversation.',
        retryable: false,
      }, 'skipped')
    }
  }

  // 4. Resolve the adapter. Email/X/TikTok/Web have no registered adapter and
  //    therefore no outbound path — fail closed.
  let adapter
  try {
    adapter = getChannel(channel)
  } catch {
    return failClaimed(admin, businessId, row, channel, attempt, {
      code: 'OUTBOUND_UNSUPPORTED',
      message: 'This channel has no outbound adapter.',
      retryable: false,
    }, 'skipped')
  }

  // 5. The outbound credential from Vault; never logged. Adapters fail closed
  //    on their own when the channel needs a credential and none is present.
  const secret = await getChannelOutboundSecret(admin, connectionId)
  const message = buildOutboundMessage(row, connectionRow.external_account_id)

  try {
    const sendResult = await adapter.sendMessage(message, secret)

    if (!sendResult.ok) {
      const failure: ChannelOutboundFailure = {
        code: 'OUTBOUND_DELIVERY_FAILED',
        message: sendResult.error || 'Provider rejected the outbound message.',
        retryable: false,
      }
      return recordDeliveryFailure(admin, businessId, row, channel, attempt, failure)
    }

    await markChannelOutboundSent(admin, businessId, outboundMessageId, {
      externalMessageId: sendResult.providerMessageId ?? null,
    })
    await logChannelEvent(admin, {
      businessId,
      channel,
      action: CHANNEL_AUDIT_EVENTS.outboundSent,
      metadata: { outboundMessageId, conversationId, attempt, providerMessageId: sendResult.providerMessageId ?? null, source },
    })

    const touch = await admin.from('channel_connections').update({ last_outbound_at: new Date().toISOString() }).eq('id', connectionId)
    if (touch.error) {
      logger.error('Channel connection outbound touch failed', { connectionId, error: touch.error.message })
    }

    return { outboundMessageId, status: 'sent', providerMessageId: sendResult.providerMessageId ?? null }
  } catch (error) {
    const failure = classifyOutboundFailure(error)
    return recordDeliveryFailure(admin, businessId, row, channel, attempt, failure)
  }
}

/**
 * Process one outbound message by id. Idempotent: a second call while the
 * first is in flight (or after a terminal state) returns 'not_claimed'.
 */
export async function processChannelOutboundById(
  admin: ChannelDb,
  businessId: string,
  outboundMessageId: string,
  opts: ChannelOutboundBridgeOptions = {},
): Promise<ChannelOutboundProcessResult> {
  if (!(await isBusinessAvailable(admin, businessId))) {
    return { outboundMessageId, status: 'not_claimed' }
  }

  const claimed = await claimChannelOutboundById(admin, businessId, outboundMessageId, opts)
  if (!claimed) return { outboundMessageId, status: 'not_claimed' }
  return processClaimedOutbound(admin, businessId, claimed)
}

/**
 * Sweep: claim a bounded batch of pending outbound rows and deliver each. Used
 * as the fire-and-forget trigger after the 4.4C completion path and by the
 * integration tests. Never throws for per-message failures — they are recorded
 * on the row.
 */
export async function processPendingChannelOutbound(
  admin: ChannelDb,
  businessId: string,
  opts: ChannelOutboundBridgeOptions = {},
): Promise<ChannelOutboundProcessResult[]> {
  if (!(await isBusinessAvailable(admin, businessId))) return []

  const claimed = await claimChannelOutboundBatch(admin, businessId, opts)
  const results: ChannelOutboundProcessResult[] = []
  for (const row of claimed) {
    results.push(await processClaimedOutbound(admin, businessId, row))
  }
  return results
}

/**
 * Fire-and-forget outbound sweep, called after a successful AI turn. The
 * provider ack to the webhook never waits for delivery, and the row-level CAS
 * claim makes a concurrent sweep harmless: whichever worker wins, exactly one
 * delivery attempt happens per outbound row.
 */
export function scheduleChannelOutboundProcessing(admin: ChannelDb, businessId: string, channel: ChannelType): void {
  void processPendingChannelOutbound(admin, businessId, { limit: DEFAULT_CHANNEL_OUTBOUND_BATCH_SIZE }).catch(
    (error: unknown) => {
      logger.error('Channel outbound processing failed', {
        businessId,
        channel,
        error: error instanceof Error ? error.message : 'Unknown error',
      })
    },
  )
}
