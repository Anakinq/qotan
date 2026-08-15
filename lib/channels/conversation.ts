/**
 * Deterministic conversation mapping (Phase 4.4A, Part 5).
 *
 * Repeated messages from the same external sender MUST resolve to the same
 * Qotan ai_conversation. The mapping key is IDENTITY-SCOPED: one channel
 * identity resolves to exactly one conversation (external_id =
 * `channel_identity:<channelIdentityId>`). The partial unique index on
 * (business_id, channel, external_id) enforces this at the database level even
 * under concurrent webhook deliveries.
 *
 * When the identity is later linked to a customer, the conversation's
 * customer_id is backfilled so history follows the person.
 */

import { logger } from '@/lib/logger'

import { channelConversationKey } from './constants'
import type { ChannelDb, ChannelType, ConversationResult } from './types'

export async function resolveConversation(
  admin: ChannelDb,
  businessId: string,
  channel: ChannelType,
  channelIdentityId: string,
  customerId: string | null,
): Promise<ConversationResult> {
  const externalId = channelConversationKey(channelIdentityId)

  const existing = await admin
    .from('ai_conversations')
    .select('id, customer_id')
    .eq('business_id', businessId)
    .eq('channel', channel)
    .eq('external_id', externalId)
    .maybeSingle()

  if (existing.error) {
    logger.error('Conversation mapping lookup failed', { businessId, channel, error: existing.error.message })
    throw new Error('Unable to resolve conversation.')
  }

  if (existing.data) {
    const id = existing.data.id as string
    const existingCustomerId = existing.data.customer_id as string | null

    if (customerId && !existingCustomerId) {
      const backfill = await admin.from('ai_conversations').update({ customer_id: customerId }).eq('id', id)
      if (backfill.error) {
        logger.error('Conversation customer backfill failed', { conversationId: id, error: backfill.error.message })
      }
    }

    return {
      conversationId: id,
      customerId: existingCustomerId ?? customerId ?? null,
      created: false,
    }
  }

  const inserted = await admin
    .from('ai_conversations')
    .insert({
      business_id: businessId,
      customer_id: customerId,
      external_id: externalId,
      channel,
      status: 'open',
      title: `${channel} conversation`,
    })
    .select('id')
    .maybeSingle()

  if (inserted.data) {
    return {
      conversationId: inserted.data.id as string,
      customerId,
      created: true,
    }
  }

  if ((inserted.error as { code?: string } | null)?.code === '23505') {
    const retry = await admin
      .from('ai_conversations')
      .select('id, customer_id')
      .eq('business_id', businessId)
      .eq('channel', channel)
      .eq('external_id', externalId)
      .maybeSingle()
    if (retry.data) {
      return {
        conversationId: retry.data.id as string,
        customerId: (retry.data.customer_id as string | null) ?? customerId ?? null,
        created: false,
      }
    }
  }

  logger.error('Conversation creation failed', { businessId, channel, error: inserted.error?.message })
  throw new Error('Unable to create conversation.')
}
