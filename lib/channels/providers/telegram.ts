/**
 * Telegram adapter (Phase 4.4B).
 *
 * Telegram uses the Bot API webhook model. A webhook is registered with the
 * bot's API token and carries an `X-Telegram-Bot-Api-Secret-Token` header whose
 * value is chosen by the business; Telegram echoes it back on every delivery.
 * That secret token is the ONLY webhook credential and it lives in Supabase
 * Vault (channel_connections.webhook_secret_id). The bot API token itself is a
 * 4.4D outbound/connect concern — the inbound path never needs it, so it is
 * never stored or read here.
 *
 *   * verification      constant-time match of X-Telegram-Bot-Api-Secret-Token
 *                       against the connection's Vault secret (fail closed)
 *   * normalization     update.message → canonical InboundMessage
 *   * safe ignores      non-message updates (edited_message, channel_post,
 *                       callback_query, …) and non-private chats are ignored,
 *                       NOT persisted and NOT audited as failures
 *   * outbound          formatOutbound is contract-complete; sendMessage throws
 *                       (delivery is Phase 4.4D)
 */

import { constantTimeEqual } from './security'
import type { ChannelAdapter, InboundMessage, OutboundMessage, SendResult, WebhookPayload } from '@/lib/channels/types'
import { ChannelInputError, ChannelVerificationError } from '@/lib/channels/errors'
import type { ChannelType } from '@/lib/channels/types'

export const TELEGRAM_SECRET_TOKEN_HEADER = 'x-telegram-bot-api-secret-token'

type TelegramMessageType =
  | 'text'
  | 'image'
  | 'document'
  | 'audio'
  | 'video'
  | 'sticker'
  | 'location'
  | 'contacts'
  | 'unsupported'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasField(message: Record<string, unknown>, key: string): boolean {
  const value = message[key]
  return value !== undefined && value !== null
}

/** Map the presence of Telegram update fields to a canonical message type. */
export function mapTelegramMessageType(message: Record<string, unknown>): TelegramMessageType {
  if (hasField(message, 'text')) return 'text'
  if (hasField(message, 'photo')) return 'image'
  if (hasField(message, 'document')) return 'document'
  if (hasField(message, 'voice') || hasField(message, 'audio')) return 'audio'
  if (hasField(message, 'video')) return 'video'
  if (hasField(message, 'sticker')) return 'sticker'
  if (hasField(message, 'location')) return 'location'
  if (hasField(message, 'contact')) return 'contacts'
  return 'unsupported'
}

/**
 * Normalize a Telegram Bot API update into canonical inbound messages.
 *
 * Returns [] for updates that carry no customer message (edited messages,
 * channel posts, group chatter) so the route can answer Telegram with 200.
 * Throws ChannelInputError for a malformed payload — a non-object body or a
 * present-but-malformed message must never be silently accepted.
 */
export function normalizeTelegramUpdate(body: unknown): InboundMessage[] {
  if (!isRecord(body)) {
    throw new ChannelInputError('Telegram update must be an object.')
  }

  const message = body.message
  if (!isRecord(message)) {
    return []
  }

  const messageId = message.message_id
  const date = message.date
  const chat = isRecord(message.chat) ? message.chat : null
  const from = isRecord(message.from) ? message.from : null

  if (typeof messageId !== 'number' || typeof date !== 'number' || chat === null || from === null) {
    throw new ChannelInputError('Telegram message is missing required fields.')
  }

  if (chat.type !== 'private') {
    // Group/supergroup/channel traffic is not a customer conversation.
    return []
  }

  if (typeof from.id !== 'number') {
    throw new ChannelInputError('Telegram message is missing a sender id.')
  }

  const chatId = typeof chat.id === 'number' ? String(chat.id) : String(from.id)
  const firstName = typeof from.first_name === 'string' ? from.first_name : null
  const lastName = typeof from.last_name === 'string' ? from.last_name : null
  const username = typeof from.username === 'string' ? from.username : null
  const fullName = [firstName, lastName].filter(Boolean).join(' ').trim() || null

  const messageType = mapTelegramMessageType(message)
  const text = typeof message.text === 'string' ? message.text : null

  return [
    {
      channel: 'telegram',
      externalMessageId: `tg:${chatId}:${messageId}`,
      externalConversationId: chatId,
      senderId: String(from.id),
      senderName: fullName ?? username,
      messageType,
      text,
      timestamp: new Date(date * 1000).toISOString(),
      direction: 'inbound',
      metadata: {
        telegram: {
          chatType: chat.type,
          isBot: from.is_bot === true,
        },
      },
    },
  ]
}

export class TelegramAdapter implements ChannelAdapter {
  readonly channel: ChannelType = 'telegram'

  async verifyWebhook(request: Request, _payload: WebhookPayload, secret: string | null): Promise<void> {
    if (!secret) {
      throw new ChannelVerificationError('Telegram webhook secret is not configured for this connection.')
    }

    const token = request.headers.get(TELEGRAM_SECRET_TOKEN_HEADER)
    if (!token || !constantTimeEqual(token, secret)) {
      throw new ChannelVerificationError('Invalid Telegram webhook secret token.')
    }
  }

  async normalizeInbound(payload: WebhookPayload, _secret: string | null): Promise<InboundMessage[]> {
    return normalizeTelegramUpdate(payload.body)
  }

  formatOutbound(message: OutboundMessage): unknown {
    return {
      chat_id: message.externalConversationId,
      text: message.text,
    }
  }

  async sendMessage(_message: OutboundMessage, _secret: string | null): Promise<SendResult> {
    throw new Error('Telegram outbound delivery is not part of Phase 4.4B.')
  }
}
