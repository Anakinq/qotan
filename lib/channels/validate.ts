/**
 * Validation for canonical channel messages (Phase 4.4A).
 *
 * Provider adapters may produce imperfect or hostile shapes; everything is
 * validated here before it is persisted or handed to the AI service. Unsupported
 * message types are NOT silently discarded — the pipeline records them as
 * 'unsupported' so the business can see what was received.
 */

import { ChannelInputError } from './errors'
import {
  CHANNEL_TYPES,
  MESSAGE_TYPES,
  MAX_EXTERNAL_CONVERSATION_ID_LENGTH,
  MAX_EXTERNAL_MESSAGE_ID_LENGTH,
  MAX_MESSAGE_TEXT_LENGTH,
  MAX_SENDER_ID_LENGTH,
  MAX_SENDER_NAME_LENGTH,
} from './constants'
import type { ChannelMessageType, ChannelType, InboundMessage, OutboundMessage } from './types'

export interface InboundValidationIssue {
  field: string
  message: string
}

export function validateInboundMessage(
  input: unknown,
): { ok: true; message: InboundMessage } | { ok: false; issues: InboundValidationIssue[] } {
  if (typeof input !== 'object' || input === null) {
    return { ok: false, issues: [{ field: '$', message: 'Inbound message must be an object.' }] }
  }

  const value = input as Record<string, unknown>
  const issues: InboundValidationIssue[] = []

  const channel = value.channel
  if (typeof channel !== 'string' || !(CHANNEL_TYPES as readonly string[]).includes(channel)) {
    issues.push({ field: 'channel', message: 'Unsupported channel.' })
  }

  const externalMessageId = value.externalMessageId
  if (
    typeof externalMessageId !== 'string' ||
    externalMessageId.trim().length === 0 ||
    externalMessageId.length > MAX_EXTERNAL_MESSAGE_ID_LENGTH
  ) {
    issues.push({ field: 'externalMessageId', message: `externalMessageId is required and must be at most ${MAX_EXTERNAL_MESSAGE_ID_LENGTH} characters.` })
  }

  const externalConversationId = value.externalConversationId
  if (
    externalConversationId !== null &&
    externalConversationId !== undefined &&
    (typeof externalConversationId !== 'string' ||
      externalConversationId.trim().length === 0 ||
      externalConversationId.length > MAX_EXTERNAL_CONVERSATION_ID_LENGTH)
  ) {
    issues.push({ field: 'externalConversationId', message: `externalConversationId must be a non-empty string of at most ${MAX_EXTERNAL_CONVERSATION_ID_LENGTH} characters, or null.` })
  }

  const senderId = value.senderId
  if (typeof senderId !== 'string' || senderId.trim().length === 0 || senderId.length > MAX_SENDER_ID_LENGTH) {
    issues.push({ field: 'senderId', message: `senderId is required and must be at most ${MAX_SENDER_ID_LENGTH} characters.` })
  }

  const senderName = value.senderName
  if (senderName !== null && senderName !== undefined && (typeof senderName !== 'string' || senderName.length > MAX_SENDER_NAME_LENGTH)) {
    issues.push({ field: 'senderName', message: `senderName must be a string of at most ${MAX_SENDER_NAME_LENGTH} characters.` })
  }

  const messageType = value.messageType
  if (typeof messageType !== 'string' || !(MESSAGE_TYPES as readonly string[]).includes(messageType)) {
    issues.push({ field: 'messageType', message: 'Unsupported message type.' })
  }

  const text = value.text
  if (text !== null && text !== undefined) {
    if (typeof text !== 'string' || text.length > MAX_MESSAGE_TEXT_LENGTH) {
      issues.push({ field: 'text', message: `text must be a string of at most ${MAX_MESSAGE_TEXT_LENGTH} characters.` })
    }
  } else if (messageType === 'text') {
    issues.push({ field: 'text', message: 'text is required for text messages.' })
  }

  const timestamp = value.timestamp
  if (typeof timestamp !== 'string' || Number.isNaN(Date.parse(timestamp))) {
    issues.push({ field: 'timestamp', message: 'timestamp must be a valid ISO date string.' })
  }

  const direction = value.direction
  if (direction !== undefined && direction !== null && direction !== 'inbound') {
    issues.push({ field: 'direction', message: 'Inbound ingestion only accepts direction "inbound".' })
  }

  const metadata = value.metadata
  if (metadata !== undefined && metadata !== null) {
    if (typeof metadata !== 'object' || Array.isArray(metadata)) {
      issues.push({ field: 'metadata', message: 'metadata must be an object.' })
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues }
  }

  return {
    ok: true,
    message: {
      channel: channel as ChannelType,
      externalMessageId: externalMessageId as string,
      externalConversationId: (externalConversationId as string | null | undefined) ?? null,
      senderId: senderId as string,
      senderName: (senderName as string | null | undefined) ?? null,
      messageType: (messageType as ChannelMessageType) ?? 'text',
      text: (text as string | null | undefined) ?? null,
      timestamp: timestamp as string,
      direction: 'inbound',
      metadata: (metadata as Record<string, unknown> | undefined) ?? {},
    },
  }
}

/**
 * Throwing wrapper used by the ingestion pipeline.
 */
export function assertValidInboundMessage(input: unknown): InboundMessage {
  const result = validateInboundMessage(input)
  if (!result.ok) {
    throw new ChannelInputError(
      `Invalid inbound message: ${result.issues.map((issue) => `${issue.field} ${issue.message}`).join('; ')}`,
    )
  }
  return result.message
}

export function isTextMessage(message: InboundMessage): boolean {
  return message.messageType === 'text' && typeof message.text === 'string' && message.text.trim().length > 0
}

export interface OutboundValidationIssue {
  field: string
  message: string
}

export function validateOutboundMessage(
  input: unknown,
): { ok: true; message: OutboundMessage } | { ok: false; issues: OutboundValidationIssue[] } {
  if (typeof input !== 'object' || input === null) {
    return { ok: false, issues: [{ field: '$', message: 'Outbound message must be an object.' }] }
  }

  const value = input as Record<string, unknown>
  const issues: OutboundValidationIssue[] = []

  const channel = value.channel
  if (typeof channel !== 'string' || !(CHANNEL_TYPES as readonly string[]).includes(channel)) {
    issues.push({ field: 'channel', message: 'Unsupported channel.' })
  }

  const conversationId = value.conversationId
  if (typeof conversationId !== 'string' || conversationId.trim().length === 0) {
    issues.push({ field: 'conversationId', message: 'conversationId is required.' })
  }

  const externalConversationId = value.externalConversationId
  if (
    externalConversationId !== null &&
    externalConversationId !== undefined &&
    (typeof externalConversationId !== 'string' || externalConversationId.trim().length === 0)
  ) {
    issues.push({ field: 'externalConversationId', message: 'externalConversationId must be a non-empty string, or null.' })
  }

  const text = value.text
  if (typeof text !== 'string' || text.trim().length === 0 || text.length > MAX_MESSAGE_TEXT_LENGTH) {
    issues.push({ field: 'text', message: `text is required and must be at most ${MAX_MESSAGE_TEXT_LENGTH} characters.` })
  }

  if (issues.length > 0) {
    return { ok: false, issues }
  }

  return {
    ok: true,
    message: {
      channel: channel as ChannelType,
      conversationId: conversationId as string,
      channelIdentityId: (value.channelIdentityId as string | null | undefined) ?? null,
      externalConversationId: (externalConversationId as string | null | undefined) ?? null,
      text: text as string,
      direction: 'outbound',
      metadata: (value.metadata as Record<string, unknown> | undefined) ?? {},
    },
  }
}

export function assertValidOutboundMessage(input: unknown): OutboundMessage {
  const result = validateOutboundMessage(input)
  if (!result.ok) {
    throw new ChannelInputError(
      `Invalid outbound message: ${result.issues.map((issue) => `${issue.field} ${issue.message}`).join('; ')}`,
    )
  }
  return result.message
}
