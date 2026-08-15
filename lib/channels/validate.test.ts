import { describe, expect, it } from 'vitest'

import { ChannelInputError } from '@/lib/channels/errors'
import { MAX_MESSAGE_TEXT_LENGTH } from '@/lib/channels/constants'
import {
  assertValidInboundMessage,
  isTextMessage,
  validateInboundMessage,
  validateOutboundMessage,
} from '@/lib/channels/validate'
import type { InboundMessage } from '@/lib/channels/types'

function baseMessage(overrides: Partial<InboundMessage> = {}): InboundMessage {
  return {
    channel: 'whatsapp',
    externalMessageId: 'wamid.1',
    externalConversationId: '15551234567',
    senderId: '15551234567',
    senderName: 'Ada',
    messageType: 'text',
    text: 'Hello',
    timestamp: new Date().toISOString(),
    direction: 'inbound',
    metadata: {},
    ...overrides,
  }
}

describe('validateInboundMessage', () => {
  it('accepts a valid inbound message', () => {
    const result = validateInboundMessage(baseMessage())
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.message.direction).toBe('inbound')
      expect(result.message.metadata).toEqual({})
    }
  })

  it('accepts every one of the 8 channel types', () => {
    const channels: InboundMessage['channel'][] = [
      'web',
      'telegram',
      'whatsapp',
      'instagram',
      'facebook',
      'x',
      'tiktok',
      'email',
    ]
    for (const channel of channels) {
      expect(validateInboundMessage(baseMessage({ channel })).ok).toBe(true)
    }
  })

  it('defaults direction to inbound when absent', () => {
    const { direction: _ignored, ...rest } = baseMessage()
    const result = validateInboundMessage(rest)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.message.direction).toBe('inbound')
  })

  it('rejects an unsupported channel', () => {
    const result = validateInboundMessage(baseMessage({ channel: 'signal' as InboundMessage['channel'] }))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.issues.some((issue) => issue.field === 'channel')).toBe(true)
  })

  it('rejects a missing or empty externalMessageId', () => {
    for (const externalMessageId of [undefined, '']) {
      const result = validateInboundMessage({ ...baseMessage(), externalMessageId })
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.issues.some((issue) => issue.field === 'externalMessageId')).toBe(true)
    }
  })

  it('rejects a missing senderId', () => {
    const result = validateInboundMessage({ ...baseMessage(), senderId: undefined })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.issues.some((issue) => issue.field === 'senderId')).toBe(true)
  })

  it('allows a null externalConversationId', () => {
    const result = validateInboundMessage(baseMessage({ externalConversationId: null }))
    expect(result.ok).toBe(true)
  })

  it('rejects text messages without text', () => {
    const result = validateInboundMessage(baseMessage({ messageType: 'text', text: null }))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.issues.some((issue) => issue.field === 'text')).toBe(true)
  })

  it('rejects text longer than the limit', () => {
    const result = validateInboundMessage(baseMessage({ text: 'x'.repeat(MAX_MESSAGE_TEXT_LENGTH + 1) }))
    expect(result.ok).toBe(false)
  })

  it('rejects an invalid timestamp', () => {
    const result = validateInboundMessage(baseMessage({ timestamp: 'not-a-date' }))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.issues.some((issue) => issue.field === 'timestamp')).toBe(true)
  })

  it('rejects an outbound direction', () => {
    const result = validateInboundMessage(baseMessage({ direction: 'outbound' as InboundMessage['direction'] }))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.issues.some((issue) => issue.field === 'direction')).toBe(true)
  })

  it('rejects non-object metadata', () => {
    const result = validateInboundMessage(baseMessage({ metadata: ['not', 'an', 'object'] as unknown as Record<string, unknown> }))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.issues.some((issue) => issue.field === 'metadata')).toBe(true)
  })
})

describe('assertValidInboundMessage', () => {
  it('throws ChannelInputError naming the offending field', () => {
    expect(() => assertValidInboundMessage(baseMessage({ externalMessageId: '' }))).toThrow(ChannelInputError)
    expect(() => assertValidInboundMessage(baseMessage({ externalMessageId: '' }))).toThrow(/externalMessageId/)
  })
})

describe('isTextMessage', () => {
  it('is true for a non-empty text message', () => {
    expect(isTextMessage(baseMessage())).toBe(true)
  })

  it('is false for empty text or unsupported types', () => {
    expect(isTextMessage(baseMessage({ text: '   ' }))).toBe(false)
    expect(isTextMessage(baseMessage({ messageType: 'sticker', text: null }))).toBe(false)
  })
})

describe('validateOutboundMessage', () => {
  it('accepts a valid outbound message', () => {
    const result = validateOutboundMessage({
      channel: 'telegram',
      conversationId: 'conv-1',
      externalConversationId: 'chat-99',
      text: 'Hello from Qotan',
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.message.direction).toBe('outbound')
      expect(result.message.channelIdentityId).toBeNull()
    }
  })

  it('rejects empty text', () => {
    expect(validateOutboundMessage({ channel: 'telegram', conversationId: 'c', text: '  ' }).ok).toBe(false)
  })

  it('rejects a missing conversationId', () => {
    expect(validateOutboundMessage({ channel: 'telegram', text: 'hi' }).ok).toBe(false)
  })

  it('rejects an unsupported channel', () => {
    expect(validateOutboundMessage({ channel: 'signal', conversationId: 'c', text: 'hi' }).ok).toBe(false)
  })
})
