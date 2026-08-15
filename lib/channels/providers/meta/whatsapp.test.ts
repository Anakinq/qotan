import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { META_SIGNATURE_HEADER } from './security'
import { mapWhatsAppMessageType, normalizeWhatsAppWebhook, WhatsAppAdapter } from './whatsapp'
import type { WebhookPayload } from '@/lib/channels/types'

const SECRET = 'meta-app-secret'

function signedPayload(body: unknown, secret = SECRET): { payload: WebhookPayload; signature: string } {
  const rawText = JSON.stringify(body)
  const signature = `sha256=${createHmac('sha256', secret).update(rawText).digest('hex')}`
  return { payload: { rawText, body, contentType: 'application/json' }, signature }
}

function textMessageBody(overrides: Record<string, unknown> = {}) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '102290129340398',
        changes: [
          {
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '15551234567', phone_number_id: '107961423147018' },
              contacts: [{ profile: { name: 'Ada' }, wa_id: '15550123456' }],
              messages: [
                {
                  from: '15550123456',
                  id: 'wamid.HBgN1_15550123456',
                  timestamp: '1715000000',
                  type: 'text',
                  text: { body: 'Do you have stock?' },
                },
              ],
            },
            field: 'messages',
          },
        ],
      },
    ],
    ...overrides,
  }
}

function webhookRequest(body: unknown, signature: string): Request {
  return new Request('https://qotan.test/api/webhooks/whatsapp?businessId=bus-1', {
    method: 'POST',
    headers: { [META_SIGNATURE_HEADER]: signature },
    body: JSON.stringify(body),
  })
}

describe('WhatsAppAdapter.verifyWebhook', () => {
  const adapter = new WhatsAppAdapter()

  it('accepts a valid signature', async () => {
    const body = textMessageBody()
    const { payload, signature } = signedPayload(body)
    await expect(adapter.verifyWebhook(webhookRequest(body, signature), payload, SECRET)).resolves.toBeUndefined()
  })

  it('rejects an invalid signature', async () => {
    const body = textMessageBody()
    const { payload } = signedPayload(body, 'wrong-secret')
    await expect(adapter.verifyWebhook(webhookRequest(body, 'sha256=deadbeef'), payload, SECRET)).rejects.toMatchObject({
      code: 'CHANNEL_INPUT_INVALID',
    })
  })

  it('rejects a missing signature header', async () => {
    const body = textMessageBody()
    const { payload } = signedPayload(body)
    const request = new Request('https://qotan.test/api/webhooks/whatsapp?businessId=bus-1', { method: 'POST', body: JSON.stringify(body) })
    await expect(adapter.verifyWebhook(request, payload, SECRET)).rejects.toMatchObject({
      code: 'CHANNEL_INPUT_INVALID',
    })
  })

  it('fails closed when no secret is configured', async () => {
    const body = textMessageBody()
    const { payload, signature } = signedPayload(body)
    await expect(adapter.verifyWebhook(webhookRequest(body, signature), payload, null)).rejects.toMatchObject({
      code: 'CHANNEL_INPUT_INVALID',
    })
  })
})

describe('normalizeWhatsAppWebhook', () => {
  it('normalizes a text message', () => {
    const [message] = normalizeWhatsAppWebhook(textMessageBody())
    expect(message).toMatchObject({
      channel: 'whatsapp',
      externalMessageId: 'wamid.HBgN1_15550123456',
      externalConversationId: '15550123456',
      senderId: '15550123456',
      senderName: 'Ada',
      messageType: 'text',
      text: 'Do you have stock?',
      direction: 'inbound',
    })
    expect((message.metadata as { whatsapp?: { phoneNumberId: string } }).whatsapp?.phoneNumberId).toBe('107961423147018')
  })

  it('ignores non-message events (statuses, errors)', () => {
    const body = {
      object: 'whatsapp_business_account',
      entry: [{ id: '1', changes: [{ value: { messaging_product: 'whatsapp', statuses: [{ id: 'wamid.X' }] }, field: 'statuses' }] }],
    }
    expect(normalizeWhatsAppWebhook(body)).toEqual([])
  })

  it('throws for a message missing the sender', () => {
    const body = textMessageBody()
    const messages = (body.entry[0].changes[0].value as Record<string, unknown>).messages as Record<string, unknown>[]
    messages[0] = { ...messages[0], from: undefined }
    expect(() => normalizeWhatsAppWebhook(body)).toThrow(/missing a sender or message id/)
  })

  it('throws for a message missing the message id', () => {
    const body = textMessageBody()
    const messages = (body.entry[0].changes[0].value as Record<string, unknown>).messages as Record<string, unknown>[]
    messages[0] = { ...messages[0], id: '' }
    expect(() => normalizeWhatsAppWebhook(body)).toThrow(/missing a sender or message id/)
  })

  it('throws for an invalid timestamp', () => {
    const body = textMessageBody()
    const messages = (body.entry[0].changes[0].value as Record<string, unknown>).messages as Record<string, unknown>[]
    messages[0] = { ...messages[0], timestamp: 'not-a-timestamp' }
    expect(() => normalizeWhatsAppWebhook(body)).toThrow(/invalid timestamp/)
  })

  it('maps unsupported types without dropping them', () => {
    const body = textMessageBody()
    const messages = (body.entry[0].changes[0].value as Record<string, unknown>).messages as Record<string, unknown>[]
    messages[0] = { ...messages[0], type: 'reaction', reaction: { emoji: '👍' } }
    const [message] = normalizeWhatsAppWebhook(body)
    expect(message.messageType).toBe('unsupported')
    expect(message.text).toBeNull()
  })

  it('supports multiple messages in one delivery', () => {
    const body = textMessageBody()
    const value = body.entry[0].changes[0].value as Record<string, unknown>
    const messages = value.messages as Record<string, unknown>[]
    value.messages = [messages[0], { ...messages[0], id: 'wamid.2', text: { body: 'Second' } }]
    const normalized = normalizeWhatsAppWebhook(body)
    expect(normalized).toHaveLength(2)
  })
})

describe('mapWhatsAppMessageType', () => {
  it('maps documented types', () => {
    expect(mapWhatsAppMessageType('text')).toBe('text')
    expect(mapWhatsAppMessageType('sticker')).toBe('sticker')
    expect(mapWhatsAppMessageType('location')).toBe('location')
    expect(mapWhatsAppMessageType('mystery')).toBe('unsupported')
  })
})
