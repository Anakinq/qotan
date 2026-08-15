/**
 * Canonical constants for the channel layer (Phase 4.4A).
 */

import type {
  ChannelConnectionStatus,
  ChannelMessageDirection,
  ChannelMessageStatus,
  ChannelMessageType,
  ChannelType,
} from './types'

export const CHANNEL_TYPES: readonly ChannelType[] = [
  'web',
  'telegram',
  'whatsapp',
  'instagram',
  'facebook',
  'x',
  'tiktok',
  'email',
]

export const MESSAGE_TYPES: readonly ChannelMessageType[] = [
  'text',
  'image',
  'document',
  'audio',
  'video',
  'sticker',
  'location',
  'contacts',
  'unsupported',
]

export const TEXT_MESSAGE_TYPES: readonly ChannelMessageType[] = ['text']

export const CHANNEL_STATUSES: readonly ChannelConnectionStatus[] = ['connected', 'disconnected', 'error']

export const CHANNEL_MESSAGE_STATUSES: readonly ChannelMessageStatus[] = [
  'received',
  'processed',
  'failed',
  'deduplicated',
  'rejected',
  'unsupported',
]

export const CHANNEL_MESSAGE_DIRECTIONS: readonly ChannelMessageDirection[] = ['inbound', 'outbound']

export const MAX_WEBHOOK_BODY_BYTES = 1_000_000

export const MAX_MESSAGE_TEXT_LENGTH = 4000

export const MAX_EXTERNAL_MESSAGE_ID_LENGTH = 200

export const MAX_EXTERNAL_CONVERSATION_ID_LENGTH = 300

export const MAX_SENDER_ID_LENGTH = 300

export const MAX_SENDER_NAME_LENGTH = 200

export const MAX_DISPLAY_NAME_LENGTH = 200

export const MAX_EXTERNAL_ACCOUNT_ID_LENGTH = 300

/**
 * Deterministic conversation key for external channels: one external sender
 * maps to exactly one Qotan ai_conversation through the channel identity.
 */
export function channelConversationKey(channelIdentityId: string): string {
  return `channel_identity:${channelIdentityId}`
}
