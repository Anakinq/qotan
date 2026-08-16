/**
 * TikTok adapter (Phase 4.4B) — contract + validation infrastructure only.
 *
 * Current capability assessment: TikTok messaging (Messages API) requires a
 * TikTok developer app, a connected business account and approval. The message
 * webhook exists only for approved apps, and the exact signature handshake
 * varies by app/integration, so it cannot be safely implemented (or faked)
 * without provider credentials.
 *
 * What 4.4B provides:
 *   * the adapter class honouring the generic ChannelAdapter contract
 *   * deterministic, defensive normalization of a documented TikTok messaging
 *     webhook shape with strict validation, so an approved integration can plug
 *     in the real signature check later
 *   * verifyWebhook FAILS CLOSED — no signature scheme is asserted in this phase
 *
 * LIVE CONNECTIVITY: NOT VERIFIED / NOT IMPLEMENTED. Blocked on developer
 * approval and a confirmed webhook signature contract.
 */

import type { ChannelAdapter, InboundMessage, OutboundMessage, SendResult, WebhookPayload } from '@/lib/channels/types'
import { ChannelInputError, ChannelVerificationError } from '@/lib/channels/errors'
import { ChannelOutboundError } from '@/lib/channels/outbound/errors'
import type { ChannelType } from '@/lib/channels/types'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Normalize a TikTok messaging webhook event list. Returns [] for
 * non-message events. Throws ChannelInputError for malformed message events.
 * NOTE: the exact TikTok field names are not guaranteed by any public, stable
 * contract Qotan can rely on yet — this is a defensive starting point, kept
 * behind the adapter so a single place changes when the real spec is known.
 */
export function normalizeTikTokWebhook(body: unknown): InboundMessage[] {
  if (!isRecord(body)) {
    return []
  }

  const events = body.events
  if (!Array.isArray(events)) {
    return []
  }

  const messages: InboundMessage[] = []

  for (const event of events) {
    if (!isRecord(event)) continue
    if (event.event !== 'message' && event.event !== 'message_new') continue

    const messageId = event.message_id
    const timestamp = event.timestamp
    const from = isRecord(event.from_user) ? event.from_user : null
    const senderId = from && typeof from.open_id === 'string' ? from.open_id : null
    const message = isRecord(event.message) ? event.message : null

    if (typeof messageId !== 'string' || messageId.length === 0 || !senderId) {
      throw new ChannelInputError('TikTok message event is missing an id or sender.')
    }
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
      throw new ChannelInputError('TikTok message event has an invalid timestamp.')
    }

    const text = message && typeof message.text === 'string' ? message.text : null
    const rawType = message && typeof message.type === 'string' ? message.type : 'TEXT'
    const messageType = rawType === 'TEXT' ? 'text' : 'unsupported'

    messages.push({
      channel: 'tiktok',
      externalMessageId: `tiktok:${messageId}`,
      externalConversationId: senderId,
      senderId,
      senderName: from && typeof from.nickname === 'string' ? from.nickname : null,
      messageType,
      text: messageType === 'text' ? text : null,
      timestamp: new Date(timestamp * 1000).toISOString(),
      direction: 'inbound',
      metadata: {
        tiktok: {
          sessionId: typeof event.session_id === 'string' ? event.session_id : null,
          rawType,
        },
      },
    })
  }

  return messages
}

export class TikTokAdapter implements ChannelAdapter {
  readonly channel: ChannelType = 'tiktok'

  async verifyWebhook(_request: Request, _payload: WebhookPayload, _secret: string | null): Promise<void> {
    throw new ChannelVerificationError('TikTok webhook signature verification is not available in Phase 4.4B.')
  }

  async normalizeInbound(payload: WebhookPayload, _secret: string | null): Promise<InboundMessage[]> {
    return normalizeTikTokWebhook(payload.body)
  }

  formatOutbound(message: OutboundMessage): unknown {
    return {
      conversation_id: message.externalConversationId,
      text: message.text,
    }
  }

  async sendMessage(_message: OutboundMessage, _secret: string | null): Promise<SendResult> {
    throw new ChannelOutboundError('TikTok outbound delivery is not implemented in Phase 4.4D.', {
      code: 'OUTBOUND_UNSUPPORTED',
    })
  }
}
