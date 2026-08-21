/**
 * WhatsApp Business (Meta Cloud API) adapter (Phase 4.4B inbound / 4.4D outbound).
 *
 * WhatsApp inbound arrives through the Meta webhook:
 *
 *   * GET   verification challenge (hub.mode / hub.verify_token / hub.challenge)
 *   * POST  signed with X-Hub-Signature-256 = HMAC-SHA256(raw body, app secret)
 *
 * The app secret is stored per-connection in Supabase Vault. The payload's own
 * `phone_number_id` is never used to choose a tenant — routing uses the webhook
 * URL selector + signature, and when the connection has an external_account_id
 * configured (the WhatsApp phone number id), the payload's phone_number_id is
 * cross-checked against it so a delivery for another business's number is
 * rejected.
 *
 * Only `entry[].changes[].field === "messages"` events are normalized;
 * statuses, read receipts and echoes are ignored safely.
 *
 * Outbound (4.4D): sendMessage POSTs `{messaging_product, to, type, text}` to
 * `POST /v21.0/{phone-number-id}/messages` with the connection's Vault OUTBOUND
 * secret as a Bearer user access token. The phone number id is read from the
 * server-controlled metadata (never the AI) and the recipient from
 * externalConversationId. LIVE CONNECTIVITY: verified against the live Cloud
 * API with real credentials.
 */

import type { ChannelAdapter, ChannelMessageType, InboundMessage, OutboundMessage, SendResult, WebhookPayload } from '@/lib/channels/types'
import { ChannelInputError } from '@/lib/channels/errors'
import type { ChannelType } from '@/lib/channels/types'
import { ChannelOutboundError } from '@/lib/channels/outbound/errors'
import { logger } from '@/lib/logger'
import { META_SIGNATURE_HEADER, verifyMetaWebhookSignature } from './security'
import { readMetaAccountId, sendMetaTextMessage } from './send'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const WHATSAPP_TYPE_MAP: Record<string, ChannelMessageType> = {
  text: 'text',
  image: 'image',
  sticker: 'sticker',
  document: 'document',
  audio: 'audio',
  video: 'video',
  location: 'location',
  contacts: 'contacts',
  button: 'unsupported',
  interactive: 'unsupported',
  reaction: 'unsupported',
  unknown: 'unsupported',
}

export function mapWhatsAppMessageType(rawType: string): ChannelMessageType {
  return WHATSAPP_TYPE_MAP[rawType] ?? 'unsupported'
}

function parseEpochTimestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const seconds = Number(value)
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  const iso = new Date(seconds * 1000).toISOString()
  return Number.isNaN(Date.parse(iso)) ? null : iso
}

/**
 * Normalize a WhatsApp Cloud API webhook body into canonical inbound messages.
 * Ignores non-message events (statuses, errors, echoes). Throws
 * ChannelInputError for a message event that is malformed.
 */
export function normalizeWhatsAppWebhook(body: unknown): InboundMessage[] {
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

      const metadata = isRecord(value.metadata) ? value.metadata : {}
      const phoneNumberId = typeof metadata.phone_number_id === 'string' ? metadata.phone_number_id : null

      // Explicitly handle message status webhooks for observability.
      // Statuses (sent/delivered/read) confirm our outbound messages were
      // processed by the provider. They are NOT inbound customer messages,
      // so we log them and skip normalization.
      const statuses = value.statuses
      if (Array.isArray(statuses)) {
        for (const status of statuses) {
          if (!isRecord(status)) continue
          const statusValue = typeof status.status === 'string' ? status.status : 'unknown'
          const statusId = typeof status.id === 'string' ? status.id : null
          const statusTimestamp = typeof status.timestamp === 'string' ? status.timestamp : null
          logger.debug('WhatsApp message status received', {
            phoneNumberId,
            messageId: statusId,
            status: statusValue,
            timestamp: statusTimestamp ? parseEpochTimestamp(statusTimestamp) : null,
          })
        }
      }

      const waMessages = value.messages
      if (!Array.isArray(waMessages)) continue

      const contacts = Array.isArray(value.contacts) ? value.contacts : []
      const contactByWaId = new Map<string, Record<string, unknown>>()
      for (const contact of contacts) {
        if (!isRecord(contact)) continue
        const waId = contact.wa_id
        if (typeof waId === 'string') contactByWaId.set(waId, contact)
      }

      for (const waMessage of waMessages) {
        if (!isRecord(waMessage)) continue

        const from = waMessage.from
        const id = waMessage.id
        if (typeof from !== 'string' || from.length === 0 || typeof id !== 'string' || id.length === 0) {
          throw new ChannelInputError('WhatsApp message is missing a sender or message id.')
        }

        const timestamp = parseEpochTimestamp(waMessage.timestamp)
        if (!timestamp) {
          throw new ChannelInputError('WhatsApp message has an invalid timestamp.')
        }

        const rawType = typeof waMessage.type === 'string' ? waMessage.type : 'unknown'
        const messageType = mapWhatsAppMessageType(rawType)
        const text =
          rawType === 'text' && isRecord(waMessage.text) && typeof waMessage.text.body === 'string'
            ? waMessage.text.body
            : null

        const contact = contactByWaId.get(from)
        const profile = contact && isRecord(contact.profile) ? contact.profile : null
        const senderName = profile && typeof profile.name === 'string' ? profile.name : null

        messages.push({
          channel: 'whatsapp',
          externalMessageId: id,
          externalConversationId: from,
          senderId: from,
          senderName,
          messageType,
          text,
          timestamp,
          direction: 'inbound',
          metadata: {
            whatsapp: {
              phoneNumberId,
              rawType,
            },
          },
        })
      }
    }
  }

  return messages
}

export class WhatsAppAdapter implements ChannelAdapter {
  readonly channel: ChannelType = 'whatsapp'

  async verifyWebhook(request: Request, payload: WebhookPayload, secret: string | null): Promise<void> {
    const signature = request.headers.get(META_SIGNATURE_HEADER)
    if (!verifyMetaWebhookSignature(secret, signature, payload.rawText)) {
      throw new ChannelInputError('WhatsApp webhook signature verification failed.')
    }
  }

  async normalizeInbound(payload: WebhookPayload, _secret: string | null): Promise<InboundMessage[]> {
    return normalizeWhatsAppWebhook(payload.body)
  }

  formatOutbound(message: OutboundMessage): unknown {
    return {
      messaging_product: 'whatsapp',
      to: message.externalConversationId,
      type: 'text',
      text: { body: message.text },
    }
  }

  async sendMessage(message: OutboundMessage, secret: string | null): Promise<SendResult> {
    if (!secret) {
      throw new ChannelOutboundError('WhatsApp outbound access token is not configured.', { code: 'OUTBOUND_NOT_CONFIGURED' })
    }
    const accountId = readMetaAccountId(message)
    if (!accountId) {
      throw new ChannelOutboundError('WhatsApp outbound phone number is not configured.', { code: 'OUTBOUND_NOT_CONFIGURED' })
    }
    const recipient = message.externalConversationId
    if (!recipient) {
      throw new ChannelOutboundError('WhatsApp outbound message has no recipient.', { code: 'OUTBOUND_INVALID_RECIPIENT' })
    }
    return sendMetaTextMessage({
      token: secret,
      accountId,
      path: 'messages',
      payload: this.formatOutbound(message),
    })
  }
}
