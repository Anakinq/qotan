/**
 * Generic inbound message ingestion (Phase 4.4A, Part 8/9).
 *
 * The single server-side entry point for a normalized inbound message from ANY
 * channel. It is channel-agnostic: provider webhook routes (4.4B) normalize
 * payloads and call this. There is NO AI call here — the AI service integration
 * arrives in 4.4C.
 *
 * Pipeline:
 *   1. validate      normalized contract (throws ChannelInputError)
 *   2. connection    assert the channel_connection exists & is enabled (fail-closed)
 *   3. dedupe        DB-backed check; the unique partial index is the authority
 *   4. identity      get-or-create channel identity; link existing customer on
 *                    deterministic match (never auto-create customers)
 *   5. conversation  deterministic, identity-scoped ai_conversation mapping
 *   6. persist       normalized channel_messages row (status 'processed' or
 *                    'unsupported'; never dropped)
 *   7. touch         connection last_webhook_at
 *   8. audit         channel.message_received / message_duplicate /
 *                    message_rejected / message_unsupported
 */

import { logger } from '@/lib/logger'

import { CHANNEL_AUDIT_EVENTS, logChannelEvent } from './audit'
import { assertChannelConnectionEnabled } from './connection'
import { TEXT_MESSAGE_TYPES } from './constants'
import { resolveConversation } from './conversation'
import { resolveChannelIdentity } from './identity'
import type { ChannelDb, InboundMessage, IngestInboundResult } from './types'
import { assertValidInboundMessage } from './validate'

export interface IngestInboundMessageInput {
  businessId: string
  /** The normalized message. The connection is resolved SERVER-SIDE by channel. */
  message: InboundMessage
  actor?: string | null
}

export async function ingestInboundMessage(
  admin: ChannelDb,
  input: IngestInboundMessageInput,
): Promise<IngestInboundResult> {
  const businessId = input.businessId
  const actor = input.actor ?? null

  let message: InboundMessage
  try {
    message = assertValidInboundMessage(input.message)
  } catch (error) {
    const rawChannel = (input.message as unknown as Record<string, unknown> | null)?.channel
    await logChannelEvent(admin, {
      businessId,
      channel: (typeof rawChannel === 'string' ? rawChannel : 'web') as InboundMessage['channel'],
      action: CHANNEL_AUDIT_EVENTS.messageRejected,
      actor,
      metadata: { reason: error instanceof Error ? error.name : 'UNKNOWN' },
    })
    return {
      status: 'rejected',
      errorCode: error instanceof Error ? error.name : 'UNKNOWN',
      message: error instanceof Error ? error.message : 'Invalid inbound message.',
    }
  }

  let connection
  try {
    connection = await assertChannelConnectionEnabled(admin, businessId, message.channel)
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Channel unavailable.'
    await logChannelEvent(admin, {
      businessId,
      channel: message.channel,
      action: CHANNEL_AUDIT_EVENTS.messageRejected,
      actor,
      metadata: { reason },
    })
    return {
      status: 'rejected',
      errorCode: error instanceof Error ? error.name : 'CHANNEL_DISABLED',
      message: reason,
    }
  }

  const existing = await admin
    .from('channel_messages')
    .select('id')
    .eq('business_id', businessId)
    .eq('channel_connection_id', connection.id)
    .eq('external_message_id', message.externalMessageId)
    .maybeSingle()

  if (existing.error) {
    logger.error('Channel message dedupe lookup failed', { businessId, channel: message.channel, error: existing.error.message })
    throw existing.error
  }

  if (existing.data) {
    await logChannelEvent(admin, {
      businessId,
      channel: message.channel,
      action: CHANNEL_AUDIT_EVENTS.messageDuplicate,
      actor,
      metadata: { externalMessageId: message.externalMessageId },
    })
    return { status: 'duplicate' }
  }

  const identity = await resolveChannelIdentity(admin, connection, message.senderId, {
    displayName: message.senderName,
  })

  const conversation = await resolveConversation(
    admin,
    businessId,
    message.channel,
    identity.channelIdentityId,
    identity.customerId,
  )

  // Non-text payloads (sticker, location, …) are recorded, not dropped, with an
  // 'unsupported' status so the AI pipeline never sees bodyless messages.
  const status = TEXT_MESSAGE_TYPES.includes(message.messageType) ? 'processed' : 'unsupported'

  const inserted = await admin
    .from('channel_messages')
    .insert({
      business_id: businessId,
      channel: message.channel,
      channel_connection_id: connection.id,
      channel_identity_id: identity.channelIdentityId,
      conversation_id: conversation.conversationId,
      external_message_id: message.externalMessageId,
      external_conversation_id: message.externalConversationId,
      direction: 'inbound',
      message_type: message.messageType,
      text: message.text,
      metadata: message.metadata,
      status,
      ai_status: null,
      processed_at: new Date().toISOString(),
    })
    .select('id')
    .maybeSingle()

  if ((inserted.error as { code?: string } | null)?.code === '23505') {
    // Concurrent identical delivery won the race — dedupe authority applies.
    await logChannelEvent(admin, {
      businessId,
      channel: message.channel,
      action: CHANNEL_AUDIT_EVENTS.messageDuplicate,
      actor,
      metadata: { externalMessageId: message.externalMessageId },
    })
    return { status: 'duplicate' }
  }

  if (inserted.error || !inserted.data) {
    logger.error('Channel message insert failed', { businessId, channel: message.channel, error: inserted.error?.message })
    throw inserted.error ?? new Error('Unable to persist channel message.')
  }

  const messageId = inserted.data.id as string

  const touch = await admin.from('channel_connections').update({ last_webhook_at: new Date().toISOString() }).eq('id', connection.id)
  if (touch.error) {
    logger.error('Channel connection activity touch failed', { connectionId: connection.id, error: touch.error.message })
  }

  await logChannelEvent(admin, {
    businessId,
    channel: message.channel,
    action: status === 'unsupported' ? CHANNEL_AUDIT_EVENTS.messageUnsupported : CHANNEL_AUDIT_EVENTS.messageReceived,
    actor,
    metadata: { messageId, conversationId: conversation.conversationId },
  })

  return {
    status: 'accepted',
    messageId,
    conversationId: conversation.conversationId,
    channelIdentityId: identity.channelIdentityId,
    customerId: identity.customerId,
    resolution: identity.status,
  }
}
