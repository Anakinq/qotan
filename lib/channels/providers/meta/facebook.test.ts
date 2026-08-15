import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { META_SIGNATURE_HEADER } from './security'
import { FacebookAdapter, normalizeFacebookWebhook } from './facebook'

const SECRET = 'meta-app-secret'

function messengerBody(overrides: Record<string, unknown> = {}) {
  return {
    object: 'page',
    entry: [
      {
        id: 'PAGE_ID_1',
        time: 1715000000000,
        messaging: [
          {
            sender: { id: 'USER_ID_1' },
            recipient: { id: 'PAGE_ID_1' },
            timestamp: 1715000000000,
            message: { mid: 'mid.123456789:abc', text: 'Hello from Messenger', seq: 12 },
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

describe('FacebookAdapter.verifyWebhook', () => {
  const adapter = new FacebookAdapter()

  it('accepts a valid Meta signature', async () => {
    const body = messengerBody()
    const { rawText, signature } = signed(body)
    const request = new Request('https://qotan.test/api/webhooks/facebook?businessId=bus-1', {
      method: 'POST',
      headers: { [META_SIGNATURE_HEADER]: signature },
      body: rawText,
    })
    await expect(adapter.verifyWebhook(request, { rawText, body, contentType: 'application/json' }, SECRET)).resolves.toBeUndefined()
  })

  it('rejects an invalid Meta signature', async () => {
    const body = messengerBody()
    const { rawText } = signed(body)
    const request = new Request('https://qotan.test/api/webhooks/facebook?businessId=bus-1', {
      method: 'POST',
      headers: { [META_SIGNATURE_HEADER]: 'sha256=0'.repeat(64) },
      body: rawText,
    })
    await expect(adapter.verifyWebhook(request, { rawText, body, contentType: 'application/json' }, SECRET)).rejects.toMatchObject({
      code: 'CHANNEL_INPUT_INVALID',
    })
  })
})

describe('normalizeFacebookWebhook', () => {
  it('normalizes a Messenger text message', () => {
    const [message] = normalizeFacebookWebhook(messengerBody())
    expect(message).toMatchObject({
      channel: 'facebook',
      externalMessageId: 'mid.123456789:abc',
      externalConversationId: 'USER_ID_1',
      senderId: 'USER_ID_1',
      messageType: 'text',
      text: 'Hello from Messenger',
      direction: 'inbound',
    })
    const fb = (message.metadata as { facebook?: { pageId: string; recipientId: string } }).facebook
    expect(fb?.pageId).toBe('PAGE_ID_1')
    expect(fb?.recipientId).toBe('PAGE_ID_1')
  })

  it('ignores receipts and postbacks', () => {
    const body = {
      object: 'page',
      entry: [{ id: 'PAGE_ID_1', messaging: [{ sender: { id: 'U1' }, recipient: { id: 'PAGE_ID_1' }, timestamp: 1, delivery: { mids: ['x'] } }] }],
    }
    expect(normalizeFacebookWebhook(body)).toEqual([])
  })

  it('throws for a message missing the message id', () => {
    const body = messengerBody()
    const messaging = (body.entry[0] as Record<string, unknown>).messaging as Record<string, unknown>[]
    messaging[0] = { ...messaging[0], message: { text: 'no mid' } }
    expect(() => normalizeFacebookWebhook(body)).toThrow(/missing a sender or message id/)
  })

  it('throws for an invalid timestamp', () => {
    const body = messengerBody()
    const messaging = (body.entry[0] as Record<string, unknown>).messaging as Record<string, unknown>[]
    messaging[0] = { ...messaging[0], timestamp: 'nope' }
    expect(() => normalizeFacebookWebhook(body)).toThrow(/invalid timestamp/)
  })

  it('records non-text messages as unsupported', () => {
    const body = messengerBody()
    const messaging = (body.entry[0] as Record<string, unknown>).messaging as Record<string, unknown>[]
    messaging[0] = { ...messaging[0], message: { mid: 'mid.9', attachments: [{ type: 'image' }] } }
    const [message] = normalizeFacebookWebhook(body)
    expect(message.messageType).toBe('unsupported')
    expect(message.text).toBeNull()
  })
})
