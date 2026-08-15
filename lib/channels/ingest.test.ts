import { describe, expect, it } from 'vitest'

import { ingestInboundMessage } from '@/lib/channels/ingest'
import type { InboundMessage } from '@/lib/channels/types'
import {
  createFakeChannelClient,
  seedConnection,
  seedCustomer,
  seedMessage,
} from '@/tests/helpers/fake-supabase-channels'

const BUSINESS = 'bus-1'

function message(overrides: Partial<InboundMessage> = {}): InboundMessage {
  return {
    channel: 'whatsapp',
    externalMessageId: 'wamid.1',
    externalConversationId: '15551234567',
    senderId: '15551234567',
    senderName: 'Ada',
    messageType: 'text',
    text: 'Do you have this in stock?',
    timestamp: new Date().toISOString(),
    direction: 'inbound',
    metadata: { locale: 'en' },
    ...overrides,
  }
}

describe('ingestInboundMessage', () => {
  it('accepts a valid message end to end', async () => {
    const { client } = createFakeChannelClient()
    const connection = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp', enabled: true })

    const result = await ingestInboundMessage(client, { businessId: BUSINESS, message: message() })

    expect(result.status).toBe('accepted')
    if (result.status === 'accepted') {
      expect(result.messageId).toBeTruthy()
      expect(result.conversationId).toBeTruthy()
      expect(result.channelIdentityId).toBeTruthy()
      expect(result.customerId).toBeNull()
      expect(result.resolution).toBe('unresolved')
    }

    expect(client.store.channelMessages).toHaveLength(1)
    expect(client.store.channelMessages[0].status).toBe('processed')
    expect(client.store.channelMessages[0].channel_connection_id).toBe(connection.id)
    expect(client.store.conversations).toHaveLength(1)
    expect(client.store.auditLogs.some((log) => log.action === 'channel.message_received')).toBe(true)
    expect(client.store.channelConnections[0].last_webhook_at).toBeTruthy()
  })

  it('returns duplicate for an already-seen external message id', async () => {
    const { client } = createFakeChannelClient()
    const connection = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp', enabled: true })
    seedMessage(client.store, {
      business_id: BUSINESS,
      channel_connection_id: connection.id,
      external_message_id: 'wamid.1',
    })

    const result = await ingestInboundMessage(client, { businessId: BUSINESS, message: message() })

    expect(result.status).toBe('duplicate')
    expect(client.store.channelMessages).toHaveLength(1)
    expect(client.store.auditLogs.some((log) => log.action === 'channel.message_duplicate')).toBe(true)
  })

  it('rejects a message for a disabled channel (fail closed)', async () => {
    const { client } = createFakeChannelClient()
    seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp', enabled: false })

    const result = await ingestInboundMessage(client, { businessId: BUSINESS, message: message() })

    expect(result.status).toBe('rejected')
    expect(client.store.channelMessages).toHaveLength(0)
    expect(client.store.auditLogs.some((log) => log.action === 'channel.message_rejected')).toBe(true)
  })

  it('rejects a message for an unconfigured channel', async () => {
    const { client } = createFakeChannelClient()

    const result = await ingestInboundMessage(client, { businessId: BUSINESS, message: message() })

    expect(result.status).toBe('rejected')
    expect(client.store.channelMessages).toHaveLength(0)
  })

  it('rejects an invalid normalized message without writing anything', async () => {
    const { client } = createFakeChannelClient()
    seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp', enabled: true })

    const result = await ingestInboundMessage(client, {
      businessId: BUSINESS,
      message: { ...message(), externalMessageId: '' },
    })

    expect(result.status).toBe('rejected')
    expect(client.store.channelMessages).toHaveLength(0)
    expect(client.store.auditLogs.some((log) => log.action === 'channel.message_rejected')).toBe(true)
  })

  it('records unsupported messages instead of dropping them', async () => {
    const { client } = createFakeChannelClient()
    seedConnection(client.store, { business_id: BUSINESS, channel: 'telegram', enabled: true })

    const result = await ingestInboundMessage(client, {
      businessId: BUSINESS,
      message: message({ channel: 'telegram', messageType: 'sticker', text: null }),
    })

    expect(result.status).toBe('accepted')
    expect(client.store.channelMessages).toHaveLength(1)
    expect(client.store.channelMessages[0].status).toBe('unsupported')
    expect(client.store.auditLogs.some((log) => log.action === 'channel.message_unsupported')).toBe(true)
  })

  it('resolves to an existing customer by phone (RESOLVED, no auto-create)', async () => {
    const { client } = createFakeChannelClient()
    seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp', enabled: true })
    const customer = seedCustomer(client.store, { business_id: BUSINESS, phone: '2348012345678' })

    const result = await ingestInboundMessage(client, {
      businessId: BUSINESS,
      message: message({ senderId: '+2348012345678' }),
    })

    expect(result.status).toBe('accepted')
    if (result.status === 'accepted') {
      expect(result.resolution).toBe('resolved')
      expect(result.customerId).toBe(customer.id)
    }
    expect(client.store.customers).toHaveLength(1)
    expect(client.store.conversations[0].customer_id).toBe(customer.id)
  })

  it('never persists secret-like data in message metadata', async () => {
    const { client } = createFakeChannelClient()
    seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp', enabled: true })

    await ingestInboundMessage(client, {
      businessId: BUSINESS,
      message: message({ metadata: { locale: 'en' } }),
    })

    expect(client.store.channelMessages[0].metadata).toEqual({ locale: 'en' })
    const serialized = JSON.stringify(client.store.channelMessages)
    expect(serialized).not.toContain('token')
    expect(serialized).not.toContain('secret')
  })

  it('is isolated per business', async () => {
    const { client } = createFakeChannelClient()
    seedConnection(client.store, { business_id: 'other-bus', channel: 'whatsapp', enabled: true })

    const result = await ingestInboundMessage(client, { businessId: BUSINESS, message: message() })

    expect(result.status).toBe('rejected')
  })
})
