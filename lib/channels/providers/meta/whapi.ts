/**
 * Whapi.Cloud WhatsApp gateway adapter (a Meta-independent WhatsApp provider).
 *
 * Whapi is an alternative WhatsApp API gateway: instead of Meta's Cloud API it
 * pairs a number and exposes the same WhatsApp messaging through its own REST
 * API (https://gate.whapi.cloud) and webhooks. It is a SEPARATE Qotan channel
 * type from 'whatsapp' (Meta) so a business can run Meta and Whapi side by
 * side, each with its own connection and credentials.
 *
 * Inbound arrives through Whapi webhooks:
 *
 *   {
 *     "messages": [{ "id", "from_me": false, "type": "text",
 *        "chat_id": "91998...@s.whatsapp.net", "timestamp": 1712995245,
 *        "text": { "body": "Hello" }, "from": "91998...", "from_name": "Gerald" }],
 *     "event": { "type": "messages", "event": "post" },
 *     "channel_id": "MANTIS-M72HC"
 *   }
 *
 *   * Only `from_me: false` messages are canonicalized. Own echoes (`from_me`)
 *     and delivery/read `statuses` arrays are ignored safely.
 *   * Webhook authenticity: Whapi lets the connection set a custom auth header
 *     (typically `Authorization: Bearer <secret>`). The `secret` argument is the
 *     connection's decrypted Vault webhook secret; verification fails closed.
 *   * Tenant routing uses the webhook URL selector + secret, never the payload.
 *
 * Outbound (4.4D): sendMessage POSTs to `POST /messages/text` on the Whapi base
 * URL with `Authorization: Bearer <token>` (the connection's Vault OUTBOUND
 * secret). The text goes in `body` (Whapi does NOT use Meta's `text.body`).
 * The chat id is `{phone}@s.whatsapp.net`; the server-controlled recipient
 * (Qotan's raw phone) is normalized to that suffix here — the AI/outbound
 * bridge never builds provider chat ids.
 */

import type { ChannelAdapter, ChannelMessageType, InboundMessage, OutboundMessage, SendResult, WebhookPayload } from '@/lib/channels/types'
import { ChannelInputError } from '@/lib/channels/errors'
import type { ChannelType } from '@/lib/channels/types'
import { ChannelOutboundError } from '@/lib/channels/outbound/errors'
import { classifyOutboundHttpStatus, isOutboundSuccess, outboundFetch, parseRetryAfter } from '@/lib/channels/outbound/http'
import { logger } from '@/lib/logger'
import { constantTimeEqual } from '../security'

export const WHAPI_BASE_URL = 'https://gate.whapi.cloud'
export const WHAPI_TEXT_PATH = '/messages/text'
export const WHAPI_RECIPIENT_SUFFIX = '@s.whatsapp.net'
export const WHAPI_SIGNATURE_HEADER = 'authorization'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const WHAPI_TYPE_MAP: Record<string, ChannelMessageType> = {
  text: 'text',
  image: 'image',
  sticker: 'sticker',
  document: 'document',
  audio: 'audio',
  voice: 'audio',
  video: 'video',
  gif: 'image',
  location: 'location',
  live_location: 'location',
  contact: 'contacts',
  contact_list: 'contacts',
  link_preview: 'text',
  reply: 'text',
  interactive: 'unsupported',
  button: 'unsupported',
  action: 'unsupported',
  group_invite: 'unsupported',
  product: 'unsupported',
  poll: 'unsupported',
  hsm: 'unsupported',
  order: 'unsupported',
  story: 'unsupported',
  carousel: 'unsupported',
  system: 'unsupported',
  call: 'unsupported',
  unknown: 'unsupported',
}

export function mapWhapiMessageType(rawType: string): ChannelMessageType {
  return WHAPI_TYPE_MAP[rawType] ?? 'unsupported'
}

function parseEpochTimestamp(value: unknown): string | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const seconds = typeof value === 'string' ? Number(value) : value
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  const iso = new Date(seconds * 1000).toISOString()
  return Number.isNaN(Date.parse(iso)) ? null : iso
}

/** Extract a text body from a Whapi message, or null for non-text types. */
function whapiTextBody(message: Record<string, unknown>, rawType: string): string | null {
  if (rawType !== 'text') return null
  const text = message.text
  if (!isRecord(text) || typeof text.body !== 'string') return null
  return text.body
}

/**
 * Normalize a Whapi webhook body into canonical inbound messages. Ignores
 * messages sent BY us (`from_me`) and non-message events (statuses, chats,
 * action/system blobs). Throws ChannelInputError for a message event that is
 * malformed.
 */
export function normalizeWhapiWebhook(body: unknown): InboundMessage[] {
  if (!isRecord(body)) {
    return []
  }

  const messages = body.messages
  if (!Array.isArray(messages)) {
    return []
  }

  const result: InboundMessage[] = []

  for (const waMessage of messages) {
    if (!isRecord(waMessage)) continue

    // Ignore our own echoes and system/action noise — only inbound customer
    // messages are canonical data.
    if (waMessage.from_me === true) continue
    const rawType = typeof waMessage.type === 'string' ? waMessage.type : 'unknown'
    if (rawType === 'action' || rawType === 'system') continue

    const from = waMessage.from
    const id = waMessage.id
    if (typeof from !== 'string' || from.length === 0 || typeof id !== 'string' || id.length === 0) {
      throw new ChannelInputError('Whapi message is missing a sender or message id.')
    }

    const timestamp = parseEpochTimestamp(waMessage.timestamp)
    if (!timestamp) {
      throw new ChannelInputError('Whapi message has an invalid timestamp.')
    }

    const messageType = mapWhapiMessageType(rawType)
    const senderName = typeof waMessage.from_name === 'string' ? waMessage.from_name : null

    result.push({
      channel: 'whapi',
      externalMessageId: id,
      // Qotan's canonical conversation key is the raw WhatsApp id (like Meta's
      // `from`), so the same sender maps deterministically to one conversation.
      externalConversationId: from,
      senderId: from,
      senderName,
      messageType,
      text: whapiTextBody(waMessage, rawType),
      timestamp,
      direction: 'inbound',
      metadata: {
        whapi: {
          chatId: typeof waMessage.chat_id === 'string' ? waMessage.chat_id : null,
          channelId: typeof body.channel_id === 'string' ? body.channel_id : null,
          rawType,
        },
      },
    })
  }

  return result
}

/**
 * Normalize a Qotan recipient (a raw E.164 phone, same shape Meta uses) into a
 * Whapi chat id by appending the `@s.whatsapp.net` suffix when not present.
 */
export function whapiRecipient(recipient: string): string {
  if (recipient.includes('@')) {
    return recipient
  }
  return `${recipient}${WHAPI_RECIPIENT_SUFFIX}`
}

/** Extract the provider message id from a successful Whapi response body. */
function extractMessageId(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null
  const record = body as Record<string, unknown>
  const messages = record.messages
  if (Array.isArray(messages) && typeof messages[0]?.id === 'string') return messages[0].id
  if (typeof record.message_id === 'string') return record.message_id
  return null
}

/** Classify a Whapi error body into a typed outbound failure. */
function classifyWhapiSendError(status: number, body: unknown, retryAfterSeconds?: number): ChannelOutboundError {
  const error =
    typeof body === 'object' && body !== null
      ? (body as Record<string, unknown>).error ?? (body as Record<string, unknown>).message
      : null
  let message = ''
  if (typeof error === 'string') {
    message = error
  } else if (isRecord(error)) {
    message = typeof error.message === 'string' ? error.message : ''
  }

  const lower = message.toLowerCase()
  if (status === 401 || status === 403 || lower.includes('unauthorized') || lower.includes('invalid token')) {
    return ChannelOutboundError.auth('Whapi rejected the outbound token.')
  }
  if (status === 404 || lower.includes('not found') || lower.includes('invalid chat')) {
    return ChannelOutboundError.invalidRecipient('The provider rejected the recipient.')
  }
  if (status === 429 || lower.includes('too many requests') || lower.includes('rate limit')) {
    return ChannelOutboundError.rateLimited('Whapi rate limited the outbound request.', status, retryAfterSeconds)
  }
  if (status >= 500 || lower.includes('temporary')) {
    return ChannelOutboundError.unavailable('Whapi service is temporarily unavailable.')
  }
  return classifyOutboundHttpStatus(status, retryAfterSeconds)
}

export class WhapiAdapter implements ChannelAdapter {
  readonly channel: ChannelType = 'whapi'

  async verifyWebhook(request: Request, payload: WebhookPayload, secret: string | null): Promise<void> {
    if (!secret) {
      throw new ChannelInputError('Whapi webhook verification failed.')
    }

    // Whapi sends a configurable custom auth header on webhooks. Qotan expects
    // the connection to set `Authorization: Bearer <secret>`; we compare the
    // token constant-time and fail closed on any mismatch or absence.
    const header = request.headers.get(WHAPI_SIGNATURE_HEADER)
    const prefix = 'Bearer '
    const token = header && header.startsWith(prefix) ? header.slice(prefix.length) : (header ?? null)

    if (!token || !constantTimeEqual(secret, token)) {
      void payload
      logger.warn('Whapi webhook signature verification failed', { channel: this.channel })
      throw new ChannelInputError('Whapi webhook signature verification failed.')
    }
  }

  async normalizeInbound(payload: WebhookPayload, _secret: string | null): Promise<InboundMessage[]> {
    return normalizeWhapiWebhook(payload.body)
  }

  formatOutbound(message: OutboundMessage): unknown {
    return {
      to: whapiRecipient(message.externalConversationId ?? ''),
      body: message.text,
    }
  }

  async sendMessage(message: OutboundMessage, secret: string | null): Promise<SendResult> {
    if (!secret) {
      throw new ChannelOutboundError('Whapi outbound token is not configured.', { code: 'OUTBOUND_NOT_CONFIGURED' })
    }
    const recipient = message.externalConversationId
    if (!recipient) {
      throw new ChannelOutboundError('Whapi outbound message has no recipient.', { code: 'OUTBOUND_INVALID_RECIPIENT' })
    }

    const response = await outboundFetch(`${WHAPI_BASE_URL}${WHAPI_TEXT_PATH}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: whapiRecipient(recipient),
        body: message.text,
      }),
    })

    if (isOutboundSuccess(response.status)) {
      return { ok: true, providerMessageId: extractMessageId(response.body) }
    }
    const retryAfter = parseRetryAfter(response.headers['retry-after'])
    throw classifyWhapiSendError(response.status, response.body, retryAfter)
  }
}
