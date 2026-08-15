import { describe, expect, it } from 'vitest'

import { normalizeTikTokWebhook, TikTokAdapter } from './tiktok'
import type { WebhookPayload } from '@/lib/channels/types'

function payload(body: unknown): WebhookPayload {
  return { rawText: JSON.stringify(body), body, contentType: 'application/json' }
}

function tiktokEvents() {
  return {
    events: [
      {
        event: 'message',
        session_id: 'session_1',
        message_id: 'msg_1',
        timestamp: 1715000000,
        from_user: { open_id: 'open_1', nickname: 'Ada' },
        message: { text: 'Hello from TikTok', type: 'TEXT' },
      },
    ],
  }
}

describe('normalizeTikTokWebhook', () => {
  it('normalizes a text message event', () => {
    const [message] = normalizeTikTokWebhook(tiktokEvents())
    expect(message).toMatchObject({
      channel: 'tiktok',
      externalMessageId: 'tiktok:msg_1',
      externalConversationId: 'open_1',
      senderId: 'open_1',
      senderName: 'Ada',
      messageType: 'text',
      text: 'Hello from TikTok',
      direction: 'inbound',
    })
  })

  it('ignores non-message events', () => {
    const body = { events: [{ event: 'app_authorized', payload: {} }] }
    expect(normalizeTikTokWebhook(body)).toEqual([])
  })

  it('throws for a message missing the sender', () => {
    const body = { events: [{ event: 'message', message_id: 'msg_1', timestamp: 1, message: { text: 'x', type: 'TEXT' } }] }
    expect(() => normalizeTikTokWebhook(body)).toThrow(/missing an id or sender/)
  })

  it('throws for an invalid timestamp', () => {
    const body = { events: [{ event: 'message', message_id: 'msg_1', from_user: { open_id: 'o' }, timestamp: 'bogus', message: { text: 'x', type: 'TEXT' } }] }
    expect(() => normalizeTikTokWebhook(body)).toThrow(/invalid timestamp/)
  })

  it('maps non-text messages to unsupported', () => {
    const body = { events: [{ event: 'message', message_id: 'msg_1', timestamp: 1, from_user: { open_id: 'o' }, message: { type: 'IMAGE', image: {} } }] }
    const [message] = normalizeTikTokWebhook(body)
    expect(message.messageType).toBe('unsupported')
  })
})

describe('TikTokAdapter', () => {
  const adapter = new TikTokAdapter()

  it('fails closed in verifyWebhook (signature scheme unproven)', async () => {
    const request = new Request('https://qotan.test/api/webhooks/tiktok?businessId=bus-1', { method: 'POST', body: JSON.stringify(tiktokEvents()) })
    await expect(adapter.verifyWebhook(request, payload(tiktokEvents()), 'any')).rejects.toMatchObject({
      code: 'CHANNEL_VERIFICATION_FAILED',
    })
  })

  it('normalizes through the adapter', async () => {
    const [message] = await adapter.normalizeInbound(payload(tiktokEvents()), null)
    expect(message.channel).toBe('tiktok')
  })
})
