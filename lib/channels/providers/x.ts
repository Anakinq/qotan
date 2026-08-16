/**
 * X (Twitter) adapter (Phase 4.4B) — contract + validation infrastructure only.
 *
 * Current capability assessment: X API v2 offers NO push webhook for inbound
 * direct messages to most accounts. The DM stream is delivered via the
 * `GET /2/dm_conversations/:id/dm_events` polling endpoint (or the deprecated
 * Account Activity API, which is no longer available to new apps). There is no
 * safe webhook handshake to build in this phase.
 *
 * What 4.4B provides:
 *   * the adapter class honouring the generic ChannelAdapter contract
 *   * deterministic normalization + validation of the documented v2 DM-event
 *     shape, so a future bridge/polling worker can hand events to the exact
 *     same pipeline
 *   * verifyWebhook FAILS CLOSED — X has no webhook signature scheme here, so
 *     nothing is ever accepted through a webhook route
 *
 * LIVE CONNECTIVITY: NOT VERIFIED / NOT IMPLEMENTED. Requires an X developer
 * app with DMs access and a polling/bridge component (infrastructure blocker).
 */

import type { ChannelAdapter, InboundMessage, OutboundMessage, SendResult, WebhookPayload } from '@/lib/channels/types'
import { ChannelInputError, ChannelVerificationError } from '@/lib/channels/errors'
import { ChannelOutboundError } from '@/lib/channels/outbound/errors'
import type { ChannelType } from '@/lib/channels/types'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The documented X API v2 DM event shape (GET dm_events response). */
export interface XDmEvent {
  id: string
  text: string | null
  event_type: string
  created_at: string
  dm_conversation_id: string
  sender_id: string
  participants: string[]
}

export function normalizeXDmEvents(body: unknown): InboundMessage[] {
  if (!isRecord(body)) {
    return []
  }

  const data = body.data
  if (!Array.isArray(data)) {
    return []
  }

  const messages: InboundMessage[] = []

  for (const event of data) {
    if (!isRecord(event)) continue
    if (event.event_type !== 'MessageCreate') continue

    const id = event.id
    const senderId = event.sender_id
    const conversationId = event.dm_conversation_id
    const createdAt = event.created_at

    if (typeof id !== 'string' || id.length === 0 || typeof senderId !== 'string' || senderId.length === 0) {
      throw new ChannelInputError('X DM event is missing an id or sender id.')
    }
    if (typeof conversationId !== 'string' || conversationId.length === 0) {
      throw new ChannelInputError('X DM event is missing a conversation id.')
    }
    if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) {
      throw new ChannelInputError('X DM event has an invalid timestamp.')
    }

    const text = typeof event.text === 'string' ? event.text : null

    messages.push({
      channel: 'x',
      externalMessageId: `x:${id}`,
      externalConversationId: conversationId,
      senderId,
      senderName: null,
      messageType: text !== null ? 'text' : 'unsupported',
      text,
      timestamp: createdAt,
      direction: 'inbound',
      metadata: {
        x: {
          eventType: event.event_type,
          participants: Array.isArray(event.participants) ? event.participants.filter((p): p is string => typeof p === 'string') : [],
        },
      },
    })
  }

  return messages
}

export class XAdapter implements ChannelAdapter {
  readonly channel: ChannelType = 'x'

  async verifyWebhook(_request: Request, _payload: WebhookPayload, _secret: string | null): Promise<void> {
    throw new ChannelVerificationError('X has no webhook delivery model in Phase 4.4B.')
  }

  async normalizeInbound(payload: WebhookPayload, _secret: string | null): Promise<InboundMessage[]> {
    return normalizeXDmEvents(payload.body)
  }

  formatOutbound(message: OutboundMessage): unknown {
    return {
      conversation_id: message.externalConversationId,
      text: message.text,
    }
  }

  async sendMessage(_message: OutboundMessage, _secret: string | null): Promise<SendResult> {
    throw new ChannelOutboundError('X outbound delivery is not implemented in Phase 4.4D.', {
      code: 'OUTBOUND_UNSUPPORTED',
    })
  }
}
