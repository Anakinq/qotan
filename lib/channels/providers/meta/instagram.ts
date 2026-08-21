/**
 * Instagram (Meta) adapter (Phase 4.4B inbound / 4.4D outbound).
 *
 * Instagram messaging shares the Meta webhook plumbing with WhatsApp:
 * X-Hub-Signature-256 on POSTs and the hub.* GET challenge. Only
 * `entry[].changes[].field === "messages"` events are normalized; story
 * mentions, comments and other Instagram events are ignored safely.
 *
 * Outbound (4.4D): sendMessage POSTs `{recipient, message}` to
 * `POST /v21.0/{ig-user-id}/messages` with the connection's Vault OUTBOUND
 * secret as a Bearer user access token.
 *
 * CONNECTIVITY STATUS: CONTRACT-TESTED via the Meta Graph API. The shared Meta
 * send client + mocked-fetch tests pin the URL, headers, payload and error
 * classification to the documented API; live delivery is NOT claimed until a
 * connected Instagram business account + approval is exercised.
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

function parseInstagramTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric <= 0) return null
  const iso = new Date(numeric).toISOString()
  if (Number.isNaN(Date.parse(iso))) return null
  return iso
}

/** Extract the text from an Instagram message's text field (string or object). */
function extractInstagramText(message: Record<string, unknown>): string | null {
  const text = message.text
  if (typeof text === 'string') return text
  if (isRecord(text) && typeof text.text === 'string') return text.text
  return null
}

/**
 * Normalize an Instagram messaging webhook body. Returns [] for non-message
 * events. Throws ChannelInputError for a present-but-malformed message event.
 */
export function normalizeInstagramWebhook(body: unknown): InboundMessage[] {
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
    const changes = entry.changes
    if (!Array.isArray(changes)) continue

    for (const change of changes) {
      if (!isRecord(change) || change.field !== 'messages') continue
      const value = change.value
      if (!isRecord(value)) continue

      const igMessages = value.messages
      if (!Array.isArray(igMessages)) continue

      const metadata = isRecord(value.metadata) ? value.metadata : {}
      const pageId = typeof metadata.page_id === 'string' ? metadata.page_id : null

      const contacts = Array.isArray(value.contacts) ? value.contacts : []
      const usernameByUserId = new Map<string, string>()
      for (const contact of contacts) {
        if (!isRecord(contact)) continue
        const username = typeof contact.username === 'string' ? contact.username : null
        const userId = typeof contact.user_id === 'string' ? contact.user_id : null
        if (username && userId) usernameByUserId.set(userId, username)
      }

      for (const igMessage of igMessages) {
        if (!isRecord(igMessage)) continue

        const from = isRecord(igMessage.from) ? igMessage.from : null
        const id = igMessage.id
        const fromId = from && typeof from.id === 'string' ? from.id : null
        if (!fromId || typeof id !== 'string' || id.length === 0) {
          throw new ChannelInputError('Instagram message is missing a sender or message id.')
        }

        const timestamp = parseInstagramTimestamp(igMessage.timestamp)
        if (!timestamp) {
          throw new ChannelInputError('Instagram message has an invalid timestamp.')
        }

        const rawType = typeof igMessage.message_type === 'string' ? igMessage.message_type : 'text'
        const isText = rawType === 'text' || rawType === 'reply'
        const text = extractInstagramText(igMessage)
        const messageType = isText ? 'text' : 'unsupported'

        const senderName =
          (from && typeof from.username === 'string' ? from.username : null) ??
          usernameByUserId.get(fromId) ??
          null

        messages.push({
          channel: 'instagram',
          externalMessageId: id,
          externalConversationId: fromId,
          senderId: fromId,
          senderName,
          messageType,
          text: isText ? text : null,
          timestamp,
          direction: 'inbound',
          metadata: {
            instagram: {
              pageId,
              rawType,
            },
          },
        })
      }
    }
  }

  return messages
}

export class InstagramAdapter implements ChannelAdapter {
  readonly channel: ChannelType = 'instagram'

  async verifyWebhook(request: Request, payload: WebhookPayload, secret: string | null): Promise<void> {
    const signature = request.headers.get(META_SIGNATURE_HEADER)
    if (!verifyMetaWebhookSignature(secret, signature, payload.rawText)) {
      throw new ChannelInputError('Instagram webhook signature verification failed.')
    }
  }

  async normalizeInbound(payload: WebhookPayload, _secret: string | null): Promise<InboundMessage[]> {
    return normalizeInstagramWebhook(payload.body)
  }

  formatOutbound(message: OutboundMessage): unknown {
    return {
      recipient: { id: message.externalConversationId },
      message: { text: message.text },
    }
  }

  async sendMessage(message: OutboundMessage, secret: string | null): Promise<SendResult> {
    if (!secret) {
      throw new ChannelOutboundError('Instagram outbound access token is not configured.', { code: 'OUTBOUND_NOT_CONFIGURED' })
    }
    const accountId = readMetaAccountId(message)
    if (!accountId) {
      throw new ChannelOutboundError('Instagram outbound account is not configured.', { code: 'OUTBOUND_NOT_CONFIGURED' })
    }
    const recipient = message.externalConversationId
    if (!recipient) {
      throw new ChannelOutboundError('Instagram outbound message has no recipient.', { code: 'OUTBOUND_INVALID_RECIPIENT' })
    }
    return sendMetaTextMessage({
      token: secret,
      accountId,
      path: 'messages',
      payload: this.formatOutbound(message),
    })
  }
}
