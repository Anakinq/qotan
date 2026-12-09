/**
 * Provider webhook ingress controller (Phase 4.4B).
 *
 * The single shared path for provider webhook deliveries. Provider webhook
 * routes are thin — they resolve the businessId from the URL, create the admin
 * client and hand the Request to this controller, which:
 *
 *   1. resolves the channel's registered adapter (or fails closed)
 *   2. looks up the business's channel_connection SERVER-SIDE (never trusts a
 *      business id from the payload body)
 *   3. reads the raw body once and verifies webhook authenticity against the
 *      connection's Vault secret
 *   4. cross-checks the connection's external_account_id against the payload's
 *      own account id (WhatsApp phone number id / Meta page id) when set
 *   5. normalizes the payload into canonical InboundMessage(s)
 *   6. hands each message to ingestInboundMessage() — the generic 4.4A pipeline
 *      (dedupe, identity, conversation, persist, audit)
 *   7. returns the provider-appropriate response
 *
 * Failures are safe: invalid signatures are rejected, nothing is persisted,
 * no identity is resolved, no AI is called, and audit events carry reason
 * categories only (never secrets, never raw payloads).
 */

import { logger } from '@/lib/logger'
import { isBusinessAvailable } from '@/lib/auth/tenant'

import { processPendingChannelMessages } from '@/lib/channels/ai/bridge'
import { CHANNEL_AUDIT_EVENTS, logChannelEvent } from '@/lib/channels/audit'
import { CHANNEL_TYPES } from '@/lib/channels/constants'
import { getChannelConnectionByChannel } from '@/lib/channels/connection'
import { ChannelConnectionError, ChannelVerificationError } from '@/lib/channels/errors'
import { ingestInboundMessage } from '@/lib/channels/ingest'
import { getChannel } from '@/lib/channels/registry'
import { getChannelMetaAppSecret, getChannelSecret } from '@/lib/channels/secrets'
import type { ChannelConnectionLike, ChannelDb, ChannelType } from '@/lib/channels/types'
import { getOwnerChatLinkByExternal } from '@/lib/owner-chat'
import { executeOwnerCommand, parseOwnerCommand } from '@/lib/owner-chat/commands'

import { registerConcreteChannelAdapters } from './index'
import { isMetaChannel, metaPayloadConnectionMismatch, verifyHubChallenge } from './meta/security'
import { readWebhookPayload } from './security'

export type WebhookIngressResult = { status: number; body: Record<string, unknown>; raw?: string }

function assertSupportedWebhookChannel(value: string): ChannelType {
  if (!(CHANNEL_TYPES as readonly string[]).includes(value)) {
    throw new ChannelConnectionError(`Unsupported webhook channel "${value}".`, 'CHANNEL_UNSUPPORTED', 404)
  }
  const channel = value as ChannelType
  try {
    getChannel(channel)
  } catch {
    throw new ChannelConnectionError(
      `Channel "${channel}" has no inbound webhook adapter in this phase.`,
      'CHANNEL_UNSUPPORTED',
      404,
    )
  }
  return channel
}

async function resolveConnection(admin: ChannelDb, businessId: string, channel: ChannelType): Promise<ChannelConnectionLike> {
  if (!(await isBusinessAvailable(admin, businessId))) {
    throw new ChannelConnectionError(
      'No channel connection found for this business.',
      'CHANNEL_CONNECTION_NOT_FOUND',
      404,
    )
  }

  const connection = await getChannelConnectionByChannel(admin, businessId, channel)
  if (!connection) {
    throw new ChannelConnectionError(
      'No channel connection found for this business.',
      'CHANNEL_CONNECTION_NOT_FOUND',
      404,
    )
  }
  return connection
}

async function auditRejected(
  admin: ChannelDb,
  connection: ChannelConnectionLike,
  reason: string,
): Promise<void> {
  await logChannelEvent(admin, {
    businessId: connection.businessId,
    channel: connection.channel,
    action: CHANNEL_AUDIT_EVENTS.webhookRejected,
    metadata: { reason },
  })
}

/** Handle a POSTed webhook delivery for a channel. */
export async function handleWebhookPost(
  admin: ChannelDb,
  channelParam: string,
  businessId: string,
  request: Request,
): Promise<WebhookIngressResult> {
  registerConcreteChannelAdapters()

  const channel = assertSupportedWebhookChannel(channelParam)
  const connection = await resolveConnection(admin, businessId, channel)

  // WhatsApp's POST HMAC is signed with Meta's App Secret, not the GET
  // challenge verify token. Keep the two credentials in separate Vault slots.
  const secret =
    channel === 'whatsapp'
      ? await getChannelMetaAppSecret(admin, connection.id)
      : await getChannelSecret(admin, connection.id)
  const adapter = getChannel(channel)

  let payload
  try {
    payload = await readWebhookPayload(request)
  } catch (error) {
    await auditRejected(admin, connection, 'malformed_payload')
    throw error
  }

  try {
    await adapter.verifyWebhook(request, payload, secret)
  } catch (error) {
    await auditRejected(admin, connection, 'verification_failed')
    throw error
  }

  const mismatch = isMetaChannel(channel) ? metaPayloadConnectionMismatch(channel, payload, connection) : null
  if (mismatch) {
    await auditRejected(admin, connection, 'tenant_mismatch')
    throw new ChannelConnectionError(mismatch, 'CHANNEL_CONNECTION_MISMATCH', 400)
  }

  let messages
  try {
    messages = await adapter.normalizeInbound(payload, secret)
  } catch (error) {
    await auditRejected(admin, connection, 'invalid_payload')
    throw error
  }

  if (!(await isBusinessAvailable(admin, businessId))) {
    throw new ChannelConnectionError(
      'No channel connection found for this business.',
      'CHANNEL_CONNECTION_NOT_FOUND',
      404,
    )
  }

  let accepted = 0
  for (const message of messages) {
    // Check if this is an owner chat message (only for telegram/whatsapp)
    if ((message.channel === 'telegram' || message.channel === 'whatsapp') && message.text) {
      const ownerLink = await getOwnerChatLinkByExternal(admin, message.channel, message.senderId)
      if (ownerLink && ownerLink.businessId === businessId) {
        // Update last_used_at
        await admin.from('owner_chat_links').update({ last_used_at: new Date().toISOString() }).eq('id', ownerLink.id)

        // Parse and execute owner command
        const { command, args } = parseOwnerCommand(message.text)
        if (command) {
          const result = await executeOwnerCommand(admin, {
            command,
            args,
            businessId,
            ownerUserId: ownerLink.ownerUserId,
            linkId: ownerLink.id,
            confirmation: false,
          })

          // Send response back via outbound queue
          const { enqueueOperatorChannelOutbound } = await import('@/lib/channels/outbound/queue')
          await enqueueOperatorChannelOutbound(admin, {
            businessId,
            channelConnectionId: ownerLink.channelConnectionId,
            channel: ownerLink.channel,
            channelIdentityId: ownerLink.channelIdentityId,
            conversationId: '', // Will be resolved by the queue
            clientMessageId: crypto.randomUUID(),
            messageType: 'text',
            text: result.text,
          })

          // If command requires confirmation, don't count as accepted for AI processing
          if (!result.requiresConfirmation) {
            accepted += 1
          }
          continue
        }
      }
    }

    const result = await ingestInboundMessage(admin, { businessId, message })
    if (result.status === 'accepted') {
      accepted += 1
    }
  }

  if (accepted > 0) {
    // Fire-and-forget: AI processing runs in the background. The 200 ACK is
    // returned to the provider immediately — the provider timeout is never
    // threatened by AI latency. CAS claiming makes concurrent sweeps harmless.
    scheduleChannelAiProcessing(admin, businessId, connection.channel)
  }

  logger.info('Provider webhook delivered', { channel, businessId, connectionId: connection.id, handled: messages.length })

  return { status: 200, body: { ok: true, handled: messages.length, accepted } }
}

/**
 * Fire-and-forget AI sweep after a successful delivery. The provider ack never
 * waits for AI, and the row-level CAS claim makes a concurrent sweep harmless:
 * whichever worker wins, exactly one AI turn happens per message.
 */
function scheduleChannelAiProcessing(admin: ChannelDb, businessId: string, channel: ChannelType): void {
  void processPendingChannelMessages(admin, businessId, { limit: 5 }).catch((error: unknown) => {
    logger.error('Channel AI processing failed', {
      businessId,
      channel,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
  })
}

/** Handle a GET webhook verification challenge (Meta hub.* handshake only). */
export async function handleWebhookGet(
  admin: ChannelDb,
  channelParam: string,
  businessId: string,
  request: Request,
): Promise<WebhookIngressResult> {
  registerConcreteChannelAdapters()

  const channel = assertSupportedWebhookChannel(channelParam)

  if (!isMetaChannel(channel)) {
    return { status: 405, body: { error: 'This channel does not support a verification challenge.' } }
  }

  const connection = await resolveConnection(admin, businessId, channel)
  const secret = await getChannelSecret(admin, connection.id)
  const searchParams = new URL(request.url).searchParams
  const challenge = verifyHubChallenge(searchParams, secret)

  if (challenge === null) {
    logger.warn('Webhook verification challenge rejected', { channel, businessId })
    throw new ChannelVerificationError('Webhook verification challenge failed.')
  }

  return { status: 200, body: { ok: true }, raw: challenge }
}
