/**
 * Channel AI bridge (Phase 4.4C + Phase 12 deterministic engine).
 *
 * Connects a claimed channel_messages row to the AI customer agent via the
 * canonical `runAgentTurn` (NEVER the HTTP-facing generateAgentResponse). It
 * owns the server-side translation between channel reality and the agent:
 *
 *   * reads the conversation's customer_id server-side to describe verification
 *   * renders a display-safe channel context section for the system prompt
 *   * runs the turn with userId null (a channel sender is never a member) and a
 *     channel-scoped rate-limit key
 *   * when no AI provider is configured, the deterministic engine handles the
 *     turn internally (Phase 12)
 *   * on success links the ai_messages transcript ids onto the channel row
 *   * on failure records a safe structured error and audits the outcome
 *
 * Results: 'completed' | 'failed' | 'skipped' | 'not_claimed'. 'not_claimed'
 * means another worker won the CAS and emits no audit.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { AiProviderError } from '@/lib/ai/types'
import { mapProviderErrorToUserMessage } from '@/lib/ai/normalize'
import {
  AiDisabledError,
  AiNotConfiguredError,
  AiRateLimitedError,
  createAgentDeps,
  runAgentTurn,
  type AgentServiceDeps,
} from '@/lib/ai/service'
import { CHANNEL_AUDIT_EVENTS, logChannelEvent } from '@/lib/channels/audit'
import type { ChannelDb, ChannelType } from '@/lib/channels/types'
import { enqueueChannelOutbound } from '@/lib/channels/outbound/queue'
import { scheduleChannelOutboundProcessing } from '@/lib/channels/outbound/bridge'
import { AppError, NotFoundError } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { isBusinessAvailable } from '@/lib/auth/tenant'

import { buildChannelPromptContext } from './context'
import {
  claimChannelAiBatch,
  claimChannelMessageForAi,
  markChannelAiCompleted,
  markChannelAiFailed,
  type ChannelAiMessageRow,
} from './queue'

export interface ChannelAiBridgeOptions {
  claimTtlMs?: number
  retryDelayMs?: number
  maxAttempts?: number
  limit?: number
  now?: Date
  /** Injectable deps for tests; defaults to createAgentDeps(). */
  deps?: AgentServiceDeps
}

export type ChannelAiProcessStatus = 'completed' | 'failed' | 'skipped' | 'not_claimed'

export interface ChannelAiProcessError {
  code: string
  message: string
  retryable: boolean
  attempt: number
}

export interface ChannelAiProcessResult {
  messageId: string
  status: ChannelAiProcessStatus
  error?: ChannelAiProcessError | null
}

interface ChannelAiFailure {
  code: string
  message: string
  retryable: boolean
}

function classifyChannelAiFailure(error: unknown): ChannelAiFailure {
  if (error instanceof AiProviderError) {
    const safe = mapProviderErrorToUserMessage(error)
    return { code: safe.code, message: safe.message, retryable: error.retryable }
  }
  if (error instanceof AiRateLimitedError) {
    return { code: 'AI_RATE_LIMITED', message: error.message, retryable: true }
  }
  if (error instanceof AiNotConfiguredError || error instanceof AiDisabledError) {
    return { code: error.code, message: error.message, retryable: false }
  }
  if (error instanceof NotFoundError) {
    return { code: error.code, message: error.message, retryable: false }
  }
  if (error instanceof AppError) {
    return { code: error.code, message: error.message, retryable: error.statusCode >= 500 }
  }
  return { code: 'AI_PROCESSING_FAILED', message: 'Channel AI processing failed.', retryable: false }
}

async function skipClaimed(
  admin: ChannelDb,
  businessId: string,
  row: ChannelAiMessageRow,
  channel: ChannelType,
  attempt: number,
  failure: ChannelAiFailure,
  reason: string,
): Promise<ChannelAiProcessResult> {
  const messageId = String(row.id)
  try {
    await markChannelAiFailed(admin, businessId, messageId, { ...failure, attempt })
    await logChannelEvent(admin, {
      businessId,
      channel,
      action: CHANNEL_AUDIT_EVENTS.aiSkipped,
      metadata: { messageId, reason, code: failure.code, attempt },
    })
  } catch (bookkeepingError) {
    logger.error('Channel AI skip bookkeeping failed', {
      businessId,
      messageId,
      error: bookkeepingError instanceof Error ? bookkeepingError.message : 'Unknown error',
    })
  }
  return { messageId, status: 'skipped', error: { ...failure, attempt } }
}

async function processClaimedMessage(
  admin: ChannelDb,
  businessId: string,
  row: ChannelAiMessageRow,
  opts: ChannelAiBridgeOptions,
): Promise<ChannelAiProcessResult> {
  const messageId = String(row.id)
  const channel = (row.channel as ChannelType) ?? 'web'
  const conversationId = (row.conversation_id as string | null) ?? null
  const attempt = typeof row.ai_attempt_count === 'number' ? row.ai_attempt_count : 1

  if (!(await isBusinessAvailable(admin, businessId))) {
    return skipClaimed(admin, businessId, row, channel, attempt, {
      code: 'BUSINESS_UNAVAILABLE',
      message: 'Business workspace is unavailable.',
      retryable: false,
    }, 'business_unavailable')
  }

  if (!conversationId) {
    return skipClaimed(admin, businessId, row, channel, attempt, {
      code: 'CONVERSATION_MISSING',
      message: 'Channel message has no conversation.',
      retryable: false,
    }, 'conversation_missing')
  }

  const text = typeof row.text === 'string' ? row.text.trim() : ''
  if (text.length === 0) {
    return skipClaimed(admin, businessId, row, channel, attempt, {
      code: 'EMPTY_TEXT',
      message: 'Channel message has no text.',
      retryable: false,
    }, 'empty_text')
  }

  const conversation = await admin
    .from('ai_conversations')
    .select('customer_id')
    .eq('business_id', businessId)
    .eq('id', conversationId)
    .maybeSingle()

  if (conversation.error) {
    logger.error('Channel AI conversation lookup failed', { businessId, messageId, error: conversation.error.message })
    throw conversation.error
  }
  if (!conversation.data) {
    return skipClaimed(admin, businessId, row, channel, attempt, {
      code: 'CONVERSATION_NOT_FOUND',
      message: 'Conversation not found.',
      retryable: false,
    }, 'conversation_not_found')
  }
  const customerId = ((conversation.data as { customer_id: string | null }).customer_id as string | null) ?? null

  let connectionDisplayName: string | null = null
  try {
    const connection = await admin
      .from('channel_connections')
      .select('display_name')
      .eq('business_id', businessId)
      .eq('id', row.channel_connection_id)
      .maybeSingle()
    if (!connection.error && connection.data?.display_name) {
      connectionDisplayName = String(connection.data.display_name)
    }
  } catch (lookupError) {
    logger.warn('Channel AI connection display name lookup failed', {
      businessId,
      messageId,
      error: lookupError instanceof Error ? lookupError.message : 'Unknown error',
    })
  }

  const channelContext = buildChannelPromptContext({
    channel,
    connectionDisplayName,
    customerId,
  })

  // Run through agent: deterministic-first, then AI provider if available
  try {
    const deps = opts.deps ?? createAgentDeps()
    const result = await runAgentTurn(
      {
        supabase: admin as unknown as SupabaseClient,
        admin: admin as unknown as SupabaseClient,
        userId: null,
        deps,
        rateLimitKey: `channel:${businessId}:${conversationId}`,
      },
      {
        businessId,
        conversationId,
        message: text,
        channelContext,
      },
    )

    await markChannelAiCompleted(admin, businessId, messageId, {
      userMessageId: result.userMessageId,
      assistantMessageId: result.assistantMessageId,
    })
    await logChannelEvent(admin, {
      businessId,
      channel,
      action: CHANNEL_AUDIT_EVENTS.aiCompleted,
      metadata: { messageId, conversationId, attempt },
    })

    // -------------------------------------------------------------------
    // Phase 14 — Outbound safety guard (Guard B)
    //
    // If the conversation was escalated during AI processing (race:
    // AI starts → human takes over → AI finishes), do NOT deliver the
    // AI response to the customer.  The message is already persisted in
    // ai_messages for the audit trail, but the outbound is suppressed.
    // -------------------------------------------------------------------
    if (conversationId) {
      const statusCheck = await admin
        .from('ai_conversations')
        .select('status')
        .eq('business_id', businessId)
        .eq('id', conversationId)
        .maybeSingle()

      if (statusCheck.data?.status === 'escalated') {
        logger.info('AI outbound suppressed — conversation handed over to human', {
          businessId,
          conversationId,
          messageId,
        })
        return { messageId, status: 'completed' }
      }
    }

    // Phase 4.4D: enqueue the assistant output for outbound delivery. This is a
    // follow-on to a completed turn, so a failure here is logged and never
    // rolls back the completion — the enqueue is exactly-once at the DB level
    // (UNIQUE on business + channel_message_id + ai_message_id).
    try {
      const enqueue = await enqueueChannelOutbound(admin, {
        businessId,
        channel,
        channelConnectionId: String(row.channel_connection_id ?? ''),
        channelIdentityId: String(row.channel_identity_id ?? ''),
        conversationId,
        channelMessageId: messageId,
        aiMessageId: result.assistantMessageId,
        messageType: 'text',
        text: result.response.text,
      })
      if (enqueue.status === 'queued') {
        scheduleChannelOutboundProcessing(admin, businessId, channel)
      }
    } catch (enqueueError) {
      logger.error('Channel outbound enqueue failed', {
        businessId,
        messageId,
        channel,
        error: enqueueError instanceof Error ? enqueueError.message : 'Unknown error',
      })
    }

    return { messageId, status: 'completed' }
  } catch (error) {
    const failure = classifyChannelAiFailure(error)
    try {
      await markChannelAiFailed(admin, businessId, messageId, { ...failure, attempt })
      await logChannelEvent(admin, {
        businessId,
        channel,
        action: CHANNEL_AUDIT_EVENTS.aiFailed,
        metadata: { messageId, conversationId, code: failure.code, retryable: failure.retryable, attempt },
      })
    } catch (bookkeepingError) {
      logger.error('Channel AI failure bookkeeping failed', {
        businessId,
        messageId,
        error: bookkeepingError instanceof Error ? bookkeepingError.message : 'Unknown error',
      })
    }
    return { messageId, status: 'failed', error: { ...failure, attempt } }
  }
}

/**
 * Process one channel message for AI by id. Idempotent: a second call while the
 * first is in flight (or after completion) returns 'not_claimed' and does
 * nothing.
 */
export async function processChannelMessageForAi(
  admin: ChannelDb,
  businessId: string,
  messageId: string,
  opts: ChannelAiBridgeOptions = {},
): Promise<ChannelAiProcessResult> {
  if (!(await isBusinessAvailable(admin, businessId))) {
    return { messageId, status: 'not_claimed' }
  }

  const claimed = await claimChannelMessageForAi(admin, businessId, messageId, opts)
  if (!claimed) return { messageId, status: 'not_claimed' }
  return processClaimedMessage(admin, businessId, claimed, opts)
}

/**
 * Sweep: claim a bounded batch of pending channel messages and process each.
 * Used as the fire-and-forget trigger after ingestion and by the integration
 * tests. Never throws for per-message failures — they are recorded on the row.
 */
export async function processPendingChannelMessages(
  admin: ChannelDb,
  businessId: string,
  opts: ChannelAiBridgeOptions = {},
): Promise<ChannelAiProcessResult[]> {
  if (!(await isBusinessAvailable(admin, businessId))) return []

  const claimed = await claimChannelAiBatch(admin, businessId, opts)
  const results: ChannelAiProcessResult[] = []
  for (const row of claimed) {
    results.push(await processClaimedMessage(admin, businessId, row, opts))
  }
  return results
}
