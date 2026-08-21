/**
 * Facebook (Meta) adapter — Messenger webhook (Phase 4.4B inbound / 4.4D outbound).
 *
 * Facebook Messenger delivers through the Meta webhook with the page-level
 * `entry[].messaging[].message` shape (recipient is the page, sender is the
 * user). POSTs are signed with X-Hub-Signature-256 and GET challenges use the
 * hub.* handshake, exactly like the other Meta channels.
 *
 * Only `entry[].messaging[]` entries carrying a message are normalized;
 * delivery/read receipts and postback events are ignored safely.
 *
 * Outbound (4.4D): sendMessage POSTs `{recipient, message}` to
 * `POST /v21.0/{page-id}/messages` with the connection's Vault OUTBOUND secret
 * as a Bearer user access token.
 *
 * CONNECTIVITY STATUS: CONTRACT-TESTED via the Meta Graph API. The shared Meta
 * send client + mocked-fetch tests pin the URL, headers, payload and error
 * classification to the documented API; live delivery is NOT claimed until a
 * Facebook page + app approval is exercised.
 */

import type { ChannelAdapter, InboundMessage, OutboundMessage, SendResult, WebhookPayload } from '@/lib/channels/types'
import { ChannelInputError } from '@/lib/channels/errors'
import type { ChannelType } from '@/lib/channels/types'
import { ChannelOutboundError } from '@/lib/channels/outbound/errors'
import { META_SIGNATURE_HEADER, verifyMetaWebhookSignature } from './security'
import { readMetaAccountId, sendMetaTextMessage } from './send'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseMessengerTimestamp(value: unknown): string | null {
  if (typeof value === 'string' || typeof value === 'number') {
    const numeric = Number(value)
    if (!Number.isFinite(numeric) || numeric <= 0) return null
    const iso = new Date(numeric).toISOString()
    if (Number.isNaN(Date.parse(iso))) return null
    return iso
  }
  return null
}

/**
 * Normalize a Facebook Messenger webhook body. Returns [] for non-message
 * events. Throws ChannelInputError for a malformed message event.
 */
export function normalizeFacebookWebhook(body: unknown): InboundMessage[] {
  if (!isRecord(body)) {
    return []
  }

  const entries = body.entry
  if (!Array.isArray(entries)) {
    return []
  }

  const messages: InboundMessage[] = []

  for (const entry of entries) {
    if (!isRecord(entry)) continue
    const pageId = typeof entry.id === 'string' ? entry.id : null
    const messaging = entry.messaging
    if (!Array.isArray(messaging)) continue

    for (const item of messaging) {
      if (!isRecord(item)) continue
      const message = isRecord(item.message) ? item.message : null
      if (!message) continue

      const sender = isRecord(item.sender) ? item.sender : null
      const recipient = isRecord(item.recipient) ? item.recipient : null
      const mid = message.mid
      const senderId = sender && typeof sender.id === 'string' ? sender.id : null
      const recipientId = recipient && typeof recipient.id === 'string' ? recipient.id : null

      if (!senderId || typeof mid !== 'string' || mid.length === 0) {
        throw new ChannelInputError('Facebook message is missing a sender or message id.')
      }

      const timestamp = parseMessengerTimestamp(item.timestamp)
      if (!timestamp) {
        throw new ChannelInputError('Facebook message has an invalid timestamp.')
      }

      const text = typeof message.text === 'string' ? message.text : null
      const messageType = text !== null ? 'text' : 'unsupported'

      messages.push({
        channel: 'facebook',
        externalMessageId: mid,
        externalConversationId: senderId,
        senderId,
        senderName: null,
        messageType,
        text,
        timestamp,
        direction: 'inbound',
        metadata: {
          facebook: {
            pageId,
            recipientId,
          },
        },
      })
    }
  }

  return messages
}

export class FacebookAdapter implements ChannelAdapter {
  readonly channel: ChannelType = 'facebook'

  async verifyWebhook(request: Request, payload: WebhookPayload, secret: string | null): Promise<void> {
    const signature = request.headers.get(META_SIGNATURE_HEADER)
    if (!verifyMetaWebhookSignature(secret, signature, payload.rawText)) {
      throw new ChannelInputError('Facebook webhook signature verification failed.')
    }
  }

  async normalizeInbound(payload: WebhookPayload, _secret: string | null): Promise<InboundMessage[]> {
    return normalizeFacebookWebhook(payload.body)
  }

  formatOutbound(message: OutboundMessage): unknown {
    return {
      recipient: { id: message.externalConversationId },
      message: { text: message.text },
    }
  }

  async sendMessage(message: OutboundMessage, secret: string | null): Promise<SendResult> {
    if (!secret) {
      throw new ChannelOutboundError('Facebook outbound access token is not configured.', { code: 'OUTBOUND_NOT_CONFIGURED' })
    }
    const accountId = readMetaAccountId(message)
    if (!accountId) {
      throw new ChannelOutboundError('Facebook outbound page is not configured.', { code: 'OUTBOUND_NOT_CONFIGURED' })
    }
    const recipient = message.externalConversationId
    if (!recipient) {
      throw new ChannelOutboundError('Facebook outbound message has no recipient.', { code: 'OUTBOUND_INVALID_RECIPIENT' })
    }
    return sendMetaTextMessage({
      token: secret,
      accountId,
      path: 'messages',
      payload: this.formatOutbound(message),
    })
  }
}
