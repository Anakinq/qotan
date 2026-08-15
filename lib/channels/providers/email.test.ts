import { describe, expect, it } from 'vitest'

import { EMAIL_SECRET_HEADER, EmailAdapter, normalizeEmailEvent } from './email'
import type { WebhookPayload } from '@/lib/channels/types'

const SECRET = 'email-shared-secret'

function payload(body: unknown): WebhookPayload {
  return { rawText: JSON.stringify(body), body, contentType: 'application/json' }
}

function emailEvent() {
  return {
    messageId: '<abc123@inbound.qotan.example>',
    from: { email: ' Ada@Example.COM ', name: 'Ada Lovelace' },
    to: ['sales@qotan.example'],
    subject: 'Question about an order',
    bodyPlain: 'Hi, do you have this in stock?',
    attachments: [{ filename: 'catalog.pdf', contentType: 'application/pdf', sizeBytes: 1024 }],
  }
}

interface EmailMetadata {
  subject: string | null
  to: string[]
  attachments: { filename: string; contentType: string | null; sizeBytes: number }[]
  hasBody: boolean
}

function emailMetadata(message: { metadata: unknown }): EmailMetadata {
  return (message.metadata as { email: EmailMetadata }).email
}

describe('normalizeEmailEvent', () => {
  it('normalizes a forwarded email with metadata (no body duplication)', () => {
    const [message] = normalizeEmailEvent(emailEvent())
    expect(message).toMatchObject({
      channel: 'email',
      externalMessageId: 'email:<abc123@inbound.qotan.example>',
      externalConversationId: 'ada@example.com',
      senderId: 'ada@example.com',
      senderName: 'Ada Lovelace',
      messageType: 'text',
      text: 'Hi, do you have this in stock?',
      direction: 'inbound',
    })
    expect(emailMetadata(message)).toEqual({
      subject: 'Question about an order',
      to: ['sales@qotan.example'],
      attachments: [{ filename: 'catalog.pdf', contentType: 'application/pdf', sizeBytes: 1024 }],
      hasBody: true,
    })
  })

  it('treats a bodyless email with attachments as a document message', () => {
    const body = { ...emailEvent(), bodyPlain: null }
    const [message] = normalizeEmailEvent(body)
    expect(message.messageType).toBe('document')
    expect(message.text).toBeNull()
  })

  it('throws when the message id is missing', () => {
    const body = { ...emailEvent(), messageId: '' }
    expect(() => normalizeEmailEvent(body)).toThrow(/missing a message id/)
  })

  it('throws when the sender address is missing', () => {
    const body = { ...emailEvent(), from: { name: 'No Email' } }
    expect(() => normalizeEmailEvent(body)).toThrow(/missing a sender address/)
  })

  it('filters non-object attachments safely', () => {
    const body = { ...emailEvent(), attachments: [{ filename: 'ok.pdf' }, 'garbage', null] }
    const [message] = normalizeEmailEvent(body)
    expect(emailMetadata(message).attachments).toHaveLength(1)
  })

  it('caps very long bodies at the contract limit', () => {
    const body = { ...emailEvent(), bodyPlain: 'x'.repeat(5000) }
    const [message] = normalizeEmailEvent(body)
    expect(message.text?.length).toBe(4000)
  })
})

describe('EmailAdapter', () => {
  const adapter = new EmailAdapter()

  it('accepts the shared secret header', async () => {
    const request = new Request('https://qotan.test/inbound/email?businessId=bus-1', {
      method: 'POST',
      headers: { [EMAIL_SECRET_HEADER]: SECRET },
      body: JSON.stringify(emailEvent()),
    })
    await expect(adapter.verifyWebhook(request, payload(emailEvent()), SECRET)).resolves.toBeUndefined()
  })

  it('rejects a wrong shared secret', async () => {
    const request = new Request('https://qotan.test/inbound/email?businessId=bus-1', {
      method: 'POST',
      headers: { [EMAIL_SECRET_HEADER]: 'wrong' },
      body: JSON.stringify(emailEvent()),
    })
    await expect(adapter.verifyWebhook(request, payload(emailEvent()), SECRET)).rejects.toMatchObject({
      code: 'CHANNEL_VERIFICATION_FAILED',
    })
  })

  it('fails closed with no configured secret', async () => {
    const request = new Request('https://qotan.test/inbound/email?businessId=bus-1', {
      method: 'POST',
      body: JSON.stringify(emailEvent()),
    })
    await expect(adapter.verifyWebhook(request, payload(emailEvent()), null)).rejects.toMatchObject({
      code: 'CHANNEL_VERIFICATION_FAILED',
    })
  })

  it('normalizes through the adapter', async () => {
    const [message] = await adapter.normalizeInbound(payload(emailEvent()), SECRET)
    expect(message.channel).toBe('email')
    expect(message.senderId).toBe('ada@example.com')
  })
})
