import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { META_SIGNATURE_HEADER } from './security'
import { InstagramAdapter, normalizeInstagramWebhook } from './instagram'

const SECRET = 'meta-app-secret'

function instagramBody(overrides: Record<string, unknown> = {}) {
  return {
    object: 'instagram',
    entry: [
      {
        id: 'entry-1',
        time: 1715000000,
        changes: [
          {
            field: 'messages',
            value: {
              id: 'entry-id',
              time: 1715000000,
              messaging_product: 'instagram',
              metadata: { page_id: '17841400000000000', account_type: 'page', account_id: '17841400000000000' },
              contacts: [{ username: 'adalovelace', user_id: '123456789' }],
              messages: [
                {
                  id: 'AGENT_THREAD_1',
                  from: { id: '123456789', username: 'adalovelace' },
                  timestamp: '1715000000',
                  text: { text: 'Hello from Instagram' },
                  message_type: 'text',
                  type: 'text',
                },
              ],
            },
          },
        ],
      },
    ],
    ...overrides,
  }
}

function signed(body: unknown, secret = SECRET): { rawText: string; signature: string } {
  const rawText = JSON.stringify(body)
  return { rawText, signature: `sha256=${createHmac('sha256', secret).update(rawText).digest('hex')}` }
}

describe('InstagramAdapter.verifyWebhook', () => {
  const adapter = new InstagramAdapter()

  it('accepts a valid Meta signature', async () => {
    const body = instagramBody()
    const { rawText, signature } = signed(body)
    const request = new Request('https://qotan.test/api/webhooks/instagram?businessId=bus-1', {
      method: 'POST',
      headers: { [META_SIGNATURE_HEADER]: signature },
      body: rawText,
    })
    await expect(adapter.verifyWebhook(request, { rawText, body, contentType: 'application/json' }, SECRET)).resolves.toBeUndefined()
  })

  it('rejects an invalid Meta signature', async () => {
    const body = instagramBody()
    const { rawText, signature } = signed(body, 'wrong')
    const request = new Request('https://qotan.test/api/webhooks/instagram?businessId=bus-1', {
      method: 'POST',
      headers: { [META_SIGNATURE_HEADER]: signature },
      body: rawText,
    })
    await expect(adapter.verifyWebhook(request, { rawText, body, contentType: 'application/json' }, SECRET)).rejects.toMatchObject({
      code: 'CHANNEL_INPUT_INVALID',
    })
  })
})

describe('normalizeInstagramWebhook', () => {
  it('normalizes a text message with the sender username', () => {
    const [message] = normalizeInstagramWebhook(instagramBody())
    expect(message).toMatchObject({
      channel: 'instagram',
      externalMessageId: 'AGENT_THREAD_1',
      externalConversationId: '123456789',
      senderId: '123456789',
      senderName: 'adalovelace',
      messageType: 'text',
      text: 'Hello from Instagram',
      direction: 'inbound',
    })
    expect((message.metadata as { instagram?: { pageId: string } }).instagram?.pageId).toBe('17841400000000000')
  })

  it('ignores non-message events (story_mention, comments)', () => {
    const body = { object: 'instagram', entry: [{ id: 'e', changes: [{ field: 'story_mentions', value: {} }] }] }
    expect(normalizeInstagramWebhook(body)).toEqual([])
  })

  it('throws for a message missing the sender id', () => {
    const body = instagramBody()
    const messages = (body.entry[0].changes[0].value as Record<string, unknown>).messages as Record<string, unknown>[]
    messages[0] = { ...messages[0], from: { username: 'nobody' } }
    expect(() => normalizeInstagramWebhook(body)).toThrow(/missing a sender or message id/)
  })

  it('throws for an invalid timestamp', () => {
    const body = instagramBody()
    const messages = (body.entry[0].changes[0].value as Record<string, unknown>).messages as Record<string, unknown>[]
    messages[0] = { ...messages[0], timestamp: 'bogus' }
    expect(() => normalizeInstagramWebhook(body)).toThrow(/invalid timestamp/)
  })

  it('maps non-text messages to unsupported', () => {
    const body = instagramBody()
    const messages = (body.entry[0].changes[0].value as Record<string, unknown>).messages as Record<string, unknown>[]
    messages[0] = { ...messages[0], message_type: 'image', text: { text: '' }, attachment: { type: 'image' } }
    const [message] = normalizeInstagramWebhook(body)
    expect(message.messageType).toBe('unsupported')
  })
})
