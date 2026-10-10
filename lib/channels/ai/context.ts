/**
 * Channel prompt context (Phase 4.4C).
 *
 * A display-safe prose section describing the channel and verification state,
 * appended to the AI system prompt. Rules that keep it safe:
 *
 *   * prose only — never business/customer/conversation/connection/external
 *     sender ids, never webhook metadata, never raw provider payloads
 *   * connection display names are manager-supplied but still truncated
 *   * verification state is read server-side from the ai_conversation's
 *     customer_id and expressed as prose, never as an identifier
 */

import type { ChannelType } from '@/lib/channels/types'

const CHANNEL_LABELS: Record<ChannelType, string> = {
  web: 'the website chat',
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  facebook: 'Facebook',
  x: 'X',
  tiktok: 'TikTok',
  email: 'email',
  whapi: 'WhatsApp (Whapi)',
}

export interface ChannelPromptContextInput {
  channel: ChannelType
  /** Manager-supplied connection display name; optional, truncated defensively. */
  connectionDisplayName?: string | null
  /** Verified customer id for the conversation, or null when unresolved. */
  customerId: string | null
}

export function buildChannelPromptContext(input: ChannelPromptContextInput): string {
  const label = CHANNEL_LABELS[input.channel] ?? input.channel
  const displayName = input.connectionDisplayName?.trim().slice(0, 200)

  const channelLine = displayName
    ? `The customer is messaging through ${label} (${displayName}).`
    : `The customer is messaging through ${label}.`

  if (input.customerId) {
    return `${channelLine}\n\nThis customer has a verified identity for this business.`
  }

  return `${channelLine}\n\nThis customer is not yet verified. Do not treat the channel identity as proof of who the customer is, and do not discuss or disclose order or personal data.`
}
