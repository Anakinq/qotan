import { describe, expect, it } from 'vitest'

import { normalizeXDmEvents, XAdapter } from './x'
import type { WebhookPayload } from '@/lib/channels/types'

function payload(body: unknown): WebhookPayload {
  return { rawText: JSON.stringify(body), body, contentType: 'application/json' }
}

function dmEvents() {
  return {
    data: [
      {
        id: 'evt_1',
        text: 'Hello from X',
        event_type: 'MessageCreate',
        created_at: '2024-05-06T16:53:20.000Z',
        dm_conversation_id: 'conv_1',
        sender_id: 'user_1',
        participants: ['user_1', 'bot_1'],
      },
    ],
  }
}

describe('normalizeXDmEvents', () => {
  it('normalizes a MessageCreate event', () => {
    const [message] = normalizeXDmEvents(dmEvents())
    expect(message).toMatchObject({
      channel: 'x',
      externalMessageId: 'x:evt_1',
      externalConversationId: 'conv_1',
      senderId: 'user_1',
      messageType: 'text',
      text: 'Hello from X',
      direction: 'inbound',
    })
  })

  it('ignores non-message events', () => {
    const body = { data: [{ id: 'evt_2', event_type: 'ParticipantsJoin', dm_conversation_id: 'c', sender_id: 'u', created_at: '2024-01-01T00:00:00Z' }] }
    expect(normalizeXDmEvents(body)).toEqual([])
  })

  it('throws for a missing sender id', () => {
    const body = { data: [{ id: 'evt_1', event_type: 'MessageCreate', dm_conversation_id: 'c', sender_id: '', created_at: '2024-01-01T00:00:00Z' }] }
    expect(() => normalizeXDmEvents(body)).toThrow(/missing an id or sender id/)
  })

  it('throws for an invalid timestamp', () => {
    const body = { data: [{ id: 'evt_1', event_type: 'MessageCreate', dm_conversation_id: 'c', sender_id: 'u', created_at: 'bogus' }] }
    expect(() => normalizeXDmEvents(body)).toThrow(/invalid timestamp/)
  })

  it('returns [] for a non-object body', () => {
    expect(normalizeXDmEvents(null)).toEqual([])
  })
})

describe('XAdapter', () => {
  const adapter = new XAdapter()

  it('fails closed in verifyWebhook (no webhook delivery model)', async () => {
    const request = new Request('https://qotan.test/api/webhooks/x?businessId=bus-1', { method: 'POST', body: JSON.stringify(dmEvents()) })
    await expect(adapter.verifyWebhook(request, payload(dmEvents()), 'any')).rejects.toMatchObject({
      code: 'CHANNEL_VERIFICATION_FAILED',
    })
  })

  it('normalizes through the adapter', async () => {
    const [message] = await adapter.normalizeInbound(payload(dmEvents()), null)
    expect(message.channel).toBe('x')
  })
})
