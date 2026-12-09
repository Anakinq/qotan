import { afterEach, describe, expect, it, vi } from 'vitest'

import type { OutboundMessage, WebhookPayload } from '@/lib/channels/types'
import {
  mapWhapiMessageType,
  normalizeWhapiWebhook,
  WHAPI_BASE_URL,
  WHAPI_RECIPIENT_SUFFIX,
  WhapiAdapter,
  whapiRecipient,
} from './whapi'

const SECRET = 'whapi-webhook-secret'

function signedPayload(body: unknown): { payload: WebhookPayload } {
  return { payload: { rawText: JSON.stringify(body), body, contentType: 'application/json' } }
}

function webhookRequest(token: string | null, extraHeaders: Record<string, string> = {}): Request {
  const headers: Record<string, string> = { ...extraHeaders }
  if (token !== null) {
    headers.Authorization = `Bearer ${token}`
  }
  return new Request('https://qotan.test/api/webhooks/whapi?businessId=bus-1', {
    method: 'POST',
    headers,
    body: '{}',
  })
}

function textMessageBody(overrides: Record<string, unknown> = {}): Record<string, any> {
  return {
    messages: [
      {
        id: 'p.w30M7fgwWD4XwHu.g4CA-gBgTwl0rVw',
        from_me: false,
        type: 'text',
        chat_id: `919984351847${WHAPI_RECIPIENT_SUFFIX}`,
        timestamp: 1712995245,
        source: 'mobile',
        text: { body: 'Do you have stock?' },
        from: '919984351847',
        from_name: 'Gerald',
      },
    ],
    event: { type: 'messages', event: 'post' },
    channel_id: 'MANTIS-M72HC',
    ...overrides,
  }
}

function outboundMessage(overrides: Partial<OutboundMessage> = {}): OutboundMessage {
  return {
    channel: 'whapi',
    conversationId: 'conv-1',
    externalConversationId: '919984351847',
    text: 'Hello from Qotan',
    direction: 'outbound',
    ...overrides,
  }
}

function mockWhapiResponse(status: number, body: unknown) {
  const fn = vi.fn(
    async (_input: unknown, _init?: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  )
  vi.stubGlobal('fetch', fn)
  return fn
}

function jsonBodyOf(call: unknown[]): unknown {
  const [, init] = call as [string, { body?: string }]
  return JSON.parse(init.body ?? '{}')
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('WhapiAdapter.verifyWebhook', () => {
  const adapter = new WhapiAdapter()

  it('accepts a valid bearer token', async () => {
    const { payload } = signedPayload(textMessageBody())
    await expect(adapter.verifyWebhook(webhookRequest(SECRET), payload, SECRET)).resolves.toBeUndefined()
  })

  it('rejects a wrong token', async () => {
    const { payload } = signedPayload(textMessageBody())
    await expect(adapter.verifyWebhook(webhookRequest('wrong'), payload, SECRET)).rejects.toMatchObject({
      code: 'CHANNEL_INPUT_INVALID',
    })
  })

  it('rejects a missing authorization header', async () => {
    const { payload } = signedPayload(textMessageBody())
    const request = new Request('https://qotan.test/api/webhooks/whapi?businessId=bus-1', {
      method: 'POST',
      body: '{}',
    })
    await expect(adapter.verifyWebhook(request, payload, SECRET)).rejects.toMatchObject({
      code: 'CHANNEL_INPUT_INVALID',
    })
  })

  it('fails closed when no secret is configured', async () => {
    const { payload } = signedPayload(textMessageBody())
    await expect(adapter.verifyWebhook(webhookRequest(SECRET), payload, null)).rejects.toMatchObject({
      code: 'CHANNEL_INPUT_INVALID',
    })
  })
})

describe('normalizeWhapiWebhook', () => {
  it('normalizes a text message', () => {
    const [message] = normalizeWhapiWebhook(textMessageBody())
    expect(message).toMatchObject({
      channel: 'whapi',
      externalMessageId: 'p.w30M7fgwWD4XwHu.g4CA-gBgTwl0rVw',
      externalConversationId: '919984351847',
      senderId: '919984351847',
      senderName: 'Gerald',
      messageType: 'text',
      text: 'Do you have stock?',
      direction: 'inbound',
    })
    const meta = message.metadata.whapi as { chatId: string; channelId: string; rawType: string }
    expect(meta.chatId).toBe(`919984351847${WHAPI_RECIPIENT_SUFFIX}`)
    expect(meta.channelId).toBe('MANTIS-M72HC')
    expect(meta.rawType).toBe('text')
  })

  it('ignores messages sent by us (from_me)', () => {
    const body = textMessageBody()
    const messages = body.messages as Record<string, unknown>[]
    messages[0] = { ...messages[0], from_me: true }
    expect(normalizeWhapiWebhook(body)).toEqual([])
  })

  it('ignores status and action/system events', () => {
    expect(
      normalizeWhapiWebhook({
        statuses: [{ id: 'x', status: 'read', recipient_id: 'r@s.whatsapp.net', timestamp: '1712995290' }],
        event: { type: 'statuses', event: 'post' },
        channel_id: 'MANTIS-M72HC',
      }),
    ).toEqual([])

    const actionBody = textMessageBody()
    const messages = actionBody.messages as Record<string, unknown>[]
    messages[0] = {
      ...messages[0],
      type: 'action',
      action: { type: 'reaction', emoji: '👍' },
      text: undefined,
    }
    expect(normalizeWhapiWebhook(actionBody)).toEqual([])
  })

  it('ignores a delivery with no messages array', () => {
    expect(normalizeWhapiWebhook({ event: { type: 'chats', event: 'post' } })).toEqual([])
  })

  it('throws for a message missing the sender', () => {
    const body = textMessageBody()
    const messages = body.messages as Record<string, unknown>[]
    messages[0] = { ...messages[0], from: undefined }
    expect(() => normalizeWhapiWebhook(body)).toThrow(/missing a sender or message id/)
  })

  it('throws for a message missing the message id', () => {
    const body = textMessageBody()
    const messages = body.messages as Record<string, unknown>[]
    messages[0] = { ...messages[0], id: '' }
    expect(() => normalizeWhapiWebhook(body)).toThrow(/missing a sender or message id/)
  })

  it('throws for an invalid timestamp', () => {
    const body = textMessageBody()
    const messages = body.messages as Record<string, unknown>[]
    messages[0] = { ...messages[0], timestamp: 'not-a-timestamp' }
    expect(() => normalizeWhapiWebhook(body)).toThrow(/invalid timestamp/)
  })

  it('maps unsupported types without dropping them', () => {
    const body = textMessageBody()
    const messages = body.messages as Record<string, unknown>[]
    messages[0] = { ...messages[0], type: 'poll', poll: { title: 'Q' } }
    const [message] = normalizeWhapiWebhook(body)
    expect(message.messageType).toBe('unsupported')
    expect(message.text).toBeNull()
  })

  it('supports multiple messages in one delivery', () => {
    const body = textMessageBody()
    const messages = body.messages as Record<string, unknown>[]
    body.messages = [messages[0], { ...messages[0], id: 'wamid.2', text: { body: 'Second' } }]
    const normalized = normalizeWhapiWebhook(body)
    expect(normalized).toHaveLength(2)
  })
})

describe('mapWhapiMessageType', () => {
  it('maps documented types', () => {
    expect(mapWhapiMessageType('text')).toBe('text')
    expect(mapWhapiMessageType('image')).toBe('image')
    expect(mapWhapiMessageType('document')).toBe('document')
    expect(mapWhapiMessageType('voice')).toBe('audio')
    expect(mapWhapiMessageType('location')).toBe('location')
    expect(mapWhapiMessageType('contact')).toBe('contacts')
    expect(mapWhapiMessageType('mystery')).toBe('unsupported')
  })
})

describe('whapiRecipient', () => {
  it('appends the whatsapp suffix to a raw phone', () => {
    expect(whapiRecipient('919984351847')).toBe(`919984351847${WHAPI_RECIPIENT_SUFFIX}`)
  })

  it('leaves an already-suffixed chat id unchanged', () => {
    expect(whapiRecipient(`919984351847${WHAPI_RECIPIENT_SUFFIX}`)).toBe(`919984351847${WHAPI_RECIPIENT_SUFFIX}`)
  })
})

describe('WhapiAdapter.sendMessage', () => {
  const adapter = new WhapiAdapter()

  it('posts to the Whapi text endpoint with a bearer token and returns the id', async () => {
    const fetchFn = mockWhapiResponse(200, { messages: [{ id: 'whapi-msg-1' }] })

    const result = await adapter.sendMessage(outboundMessage(), SECRET)

    expect(result).toEqual({ ok: true, providerMessageId: 'whapi-msg-1' })
    expect(fetchFn).toHaveBeenCalledTimes(1)
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe(`${WHAPI_BASE_URL}/messages/text`)
    expect((init as { headers: Record<string, string> }).headers.Authorization).toBe(`Bearer ${SECRET}`)
    expect(jsonBodyOf(fetchFn.mock.calls[0])).toEqual({
      to: `919984351847${WHAPI_RECIPIENT_SUFFIX}`,
      body: 'Hello from Qotan',
    })
  })

  it('fails closed without a token', async () => {
    const fetchFn = mockWhapiResponse(200, {})
    await expect(adapter.sendMessage(outboundMessage(), null)).rejects.toMatchObject({
      code: 'OUTBOUND_NOT_CONFIGURED',
      retryable: false,
    })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('fails closed without a recipient', async () => {
    const fetchFn = mockWhapiResponse(200, {})
    await expect(adapter.sendMessage(outboundMessage({ externalConversationId: null }), SECRET)).rejects.toMatchObject({
      code: 'OUTBOUND_INVALID_RECIPIENT',
      retryable: false,
    })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('classifies a rejected token as a permanent auth failure', async () => {
    mockWhapiResponse(401, { message: 'Unauthorized' })
    await expect(adapter.sendMessage(outboundMessage(), SECRET)).rejects.toMatchObject({
      code: 'OUTBOUND_AUTH',
      retryable: false,
    })
  })

  it('classifies an invalid chat as permanent', async () => {
    mockWhapiResponse(404, { message: 'Invalid chat' })
    await expect(adapter.sendMessage(outboundMessage(), SECRET)).rejects.toMatchObject({
      code: 'OUTBOUND_INVALID_RECIPIENT',
      retryable: false,
    })
  })

  it('classifies a rate limit as retryable', async () => {
    mockWhapiResponse(429, { message: 'Too many requests' })
    await expect(adapter.sendMessage(outboundMessage(), SECRET)).rejects.toMatchObject({
      code: 'OUTBOUND_RATE_LIMITED',
      retryable: true,
    })
  })

  it('classifies a 5xx as retryable', async () => {
    mockWhapiResponse(500, { message: 'Server error' })
    await expect(adapter.sendMessage(outboundMessage(), SECRET)).rejects.toMatchObject({
      code: 'OUTBOUND_UNAVAILABLE',
      retryable: true,
    })
  })

  it('treats a 2xx with an unparseable body as sent (at-least-once)', async () => {
    const fetchFn = vi.fn(
      async (_input: unknown, _init?: unknown) => new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } }),
    )
    vi.stubGlobal('fetch', fetchFn)
    const result = await adapter.sendMessage(outboundMessage(), SECRET)
    expect(result).toEqual({ ok: true, providerMessageId: null })
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('never leaks the token into an error message', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('ETIMEDOUT')
    })
    vi.stubGlobal('fetch', fetchFn)
    const error = (await adapter.sendMessage(outboundMessage(), SECRET).catch((e: unknown) => e)) as Error
    expect(error).toMatchObject({ code: 'OUTBOUND_NETWORK', retryable: true })
    expect(error.message).not.toContain(SECRET)
  })

  it('never forwards tenant, connection, or identity identifiers to Whapi', async () => {
    const fetchFn = mockWhapiResponse(200, { messages: [{ id: 'whapi-x' }] })
    const message = outboundMessage({
      id: 'out-1',
      channelIdentityId: 'chid-1',
      metadata: {
        outbound: { accountId: 'ACCOUNT_ID' },
        businessId: 'b-1',
        connectionId: 'conn-1',
      },
    })

    const result = await adapter.sendMessage(message, SECRET)

    expect(result).toEqual({ ok: true, providerMessageId: 'whapi-x' })
    const serialized = JSON.stringify(fetchFn.mock.calls[0])
    expect(serialized).not.toContain('b-1')
    expect(serialized).not.toContain('conn-1')
    expect(serialized).not.toContain('chid-1')
    expect(serialized).not.toContain('out-1')
  })
})
