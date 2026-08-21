import { afterEach, describe, expect, it, vi } from 'vitest'

import { FacebookAdapter } from './facebook'
import { InstagramAdapter } from './instagram'
import { META_GRAPH_BASE_URL, readMetaAccountId } from './send'
import { WhatsAppAdapter } from './whatsapp'
import type { OutboundMessage } from '@/lib/channels/types'

const TOKEN = 'meta-user-access-token'

function outboundMessage(channel: 'whatsapp' | 'instagram' | 'facebook', overrides: Partial<OutboundMessage> = {}): OutboundMessage {
  return {
    channel,
    conversationId: 'conv-1',
    externalConversationId: '15550123456',
    text: 'Hello from Qotan',
    direction: 'outbound',
    metadata: { outbound: { accountId: 'ACCOUNT_ID' } },
    ...overrides,
  }
}

function mockMetaResponse(status: number, body: unknown) {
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

function mockMetaTextResponse(status: number, rawText: string) {
  const fn = vi.fn(
    async (_input: unknown, _init?: unknown) =>
      new Response(rawText, { status, headers: { 'Content-Type': 'text/plain' } }),
  )
  vi.stubGlobal('fetch', fn)
  return fn
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('WhatsAppAdapter.sendMessage', () => {
  const adapter = new WhatsAppAdapter()

  it('sends the Cloud API payload and returns the wamid', async () => {
    const fetchFn = mockMetaResponse(200, { messages: [{ id: 'wamid.AQIH' }] })

    const result = await adapter.sendMessage(outboundMessage('whatsapp'), TOKEN)

    expect(result).toEqual({ ok: true, providerMessageId: 'wamid.AQIH' })
    expect(fetchFn).toHaveBeenCalledTimes(1)
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe(`${META_GRAPH_BASE_URL}/ACCOUNT_ID/messages`)
    expect((init as { headers: Record<string, string> }).headers.Authorization).toBe(`Bearer ${TOKEN}`)
    expect(jsonBodyOf(fetchFn.mock.calls[0])).toEqual({
      messaging_product: 'whatsapp',
      to: '15550123456',
      type: 'text',
      text: { body: 'Hello from Qotan' },
    })
  })

  it('fails closed without a token', async () => {
    const fetchFn = mockMetaResponse(200, {})
    await expect(adapter.sendMessage(outboundMessage('whatsapp'), null)).rejects.toMatchObject({
      code: 'OUTBOUND_NOT_CONFIGURED',
      retryable: false,
    })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('fails closed without a server-controlled account id', async () => {
    const fetchFn = mockMetaResponse(200, {})
    const message = outboundMessage('whatsapp', { metadata: undefined })
    await expect(adapter.sendMessage(message, TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_NOT_CONFIGURED',
      retryable: false,
    })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('fails closed without a recipient', async () => {
    const fetchFn = mockMetaResponse(200, {})
    const message = outboundMessage('whatsapp', { externalConversationId: null })
    await expect(adapter.sendMessage(message, TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_INVALID_RECIPIENT',
      retryable: false,
    })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('classifies a rejected token as a permanent auth failure', async () => {
    mockMetaResponse(400, { error: { message: 'Invalid OAuth access token.', code: 190 } })
    await expect(adapter.sendMessage(outboundMessage('whatsapp'), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_AUTH',
      retryable: false,
    })
  })

  it('classifies an invalid recipient as permanent', async () => {
    mockMetaResponse(400, {
      error: {
        message: 'There is no phone number that corresponds to that WhatsApp Business Account',
        code: 100,
        error_subcode: 131026,
      },
    })
    await expect(adapter.sendMessage(outboundMessage('whatsapp'), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_INVALID_RECIPIENT',
      retryable: false,
    })
  })

  it('classifies a rate limit as retryable', async () => {
    mockMetaResponse(429, { error: { message: 'Rate limit reached', code: 130429 } })
    await expect(adapter.sendMessage(outboundMessage('whatsapp'), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_RATE_LIMITED',
      retryable: true,
    })
  })

  it('classifies a 5xx as retryable', async () => {
    mockMetaResponse(500, { error: { message: 'Server error', code: 1 } })
    await expect(adapter.sendMessage(outboundMessage('whatsapp'), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_UNAVAILABLE',
      retryable: true,
    })
  })

  it('never leaks the token into an error message', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('ETIMEDOUT')
    })
    vi.stubGlobal('fetch', fetchFn)
    const error = (await adapter.sendMessage(outboundMessage('whatsapp'), TOKEN).catch((e: unknown) => e)) as Error
    expect(error).toMatchObject({ code: 'OUTBOUND_NETWORK', retryable: true })
    expect(error.message).not.toContain(TOKEN)
  })
})

describe('InstagramAdapter.sendMessage', () => {
  const adapter = new InstagramAdapter()

  it('sends the IG API payload and returns the message id', async () => {
    const fetchFn = mockMetaResponse(200, { message_id: 'ig-987654321' })

    const result = await adapter.sendMessage(outboundMessage('instagram', { externalConversationId: 'igi-555' }), TOKEN)

    expect(result).toEqual({ ok: true, providerMessageId: 'ig-987654321' })
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe(`${META_GRAPH_BASE_URL}/ACCOUNT_ID/messages`)
    expect((init as { headers: Record<string, string> }).headers.Authorization).toBe(`Bearer ${TOKEN}`)
    expect(jsonBodyOf(fetchFn.mock.calls[0])).toEqual({ recipient: { id: 'igi-555' }, message: { text: 'Hello from Qotan' } })
  })

  it('fails closed without an account id', async () => {
    const fetchFn = mockMetaResponse(200, {})
    await expect(adapter.sendMessage(outboundMessage('instagram', { metadata: undefined }), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_NOT_CONFIGURED',
    })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('fails closed without a Vault token', async () => {
    const fetchFn = mockMetaResponse(200, {})
    await expect(adapter.sendMessage(outboundMessage('instagram'), null)).rejects.toMatchObject({
      code: 'OUTBOUND_NOT_CONFIGURED',
      retryable: false,
    })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('classifies a rejected token as a permanent auth failure without leaking it', async () => {
    mockMetaResponse(400, { error: { message: 'Invalid OAuth access token.', code: 190 } })
    const error = (await adapter.sendMessage(outboundMessage('instagram'), TOKEN).catch((e: unknown) => e)) as Error
    expect(error).toMatchObject({ code: 'OUTBOUND_AUTH', retryable: false })
    expect(error.message).not.toContain(TOKEN)
  })

  it('classifies a rate limit as retryable', async () => {
    mockMetaResponse(429, { error: { message: 'Rate limit reached', code: 130429 } })
    await expect(adapter.sendMessage(outboundMessage('instagram'), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_RATE_LIMITED',
      retryable: true,
    })
  })

  it('classifies a 5xx as retryable', async () => {
    mockMetaResponse(500, { error: { message: 'Server error', code: 1 } })
    await expect(adapter.sendMessage(outboundMessage('instagram'), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_UNAVAILABLE',
      retryable: true,
    })
  })

  it('treats a 2xx with an unparseable body as sent (at-least-once)', async () => {
    const fetchFn = mockMetaTextResponse(200, 'not json at all')
    const result = await adapter.sendMessage(outboundMessage('instagram'), TOKEN)
    expect(result).toEqual({ ok: true, providerMessageId: null })
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('classifies a 5xx with a malformed body as retryable', async () => {
    mockMetaTextResponse(502, 'Bad Gateway')
    await expect(adapter.sendMessage(outboundMessage('instagram'), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_UNAVAILABLE',
      retryable: true,
    })
  })
})

describe('FacebookAdapter.sendMessage', () => {
  const adapter = new FacebookAdapter()

  it('sends the Messenger payload and returns the message id', async () => {
    const fetchFn = mockMetaResponse(200, { message_id: 'fb-111111' })

    const result = await adapter.sendMessage(outboundMessage('facebook', { externalConversationId: 'fbuser-9' }), TOKEN)

    expect(result).toEqual({ ok: true, providerMessageId: 'fb-111111' })
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe(`${META_GRAPH_BASE_URL}/ACCOUNT_ID/messages`)
    expect((init as { headers: Record<string, string> }).headers.Authorization).toBe(`Bearer ${TOKEN}`)
    expect(jsonBodyOf(fetchFn.mock.calls[0])).toEqual({ recipient: { id: 'fbuser-9' }, message: { text: 'Hello from Qotan' } })
  })

  it('fails closed without a recipient', async () => {
    const fetchFn = mockMetaResponse(200, {})
    await expect(adapter.sendMessage(outboundMessage('facebook', { externalConversationId: null }), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_INVALID_RECIPIENT',
    })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('fails closed without a Vault token', async () => {
    const fetchFn = mockMetaResponse(200, {})
    await expect(adapter.sendMessage(outboundMessage('facebook'), null)).rejects.toMatchObject({
      code: 'OUTBOUND_NOT_CONFIGURED',
      retryable: false,
    })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('fails closed without a server-controlled page id', async () => {
    const fetchFn = mockMetaResponse(200, {})
    await expect(adapter.sendMessage(outboundMessage('facebook', { metadata: undefined }), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_NOT_CONFIGURED',
      retryable: false,
    })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('classifies a rejected token as a permanent auth failure without leaking it', async () => {
    mockMetaResponse(400, { error: { message: 'Invalid OAuth access token.', code: 190 } })
    const error = (await adapter.sendMessage(outboundMessage('facebook'), TOKEN).catch((e: unknown) => e)) as Error
    expect(error).toMatchObject({ code: 'OUTBOUND_AUTH', retryable: false })
    expect(error.message).not.toContain(TOKEN)
  })

  it('classifies a rate limit as retryable', async () => {
    mockMetaResponse(429, { error: { message: 'Rate limit reached', code: 130429 } })
    await expect(adapter.sendMessage(outboundMessage('facebook'), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_RATE_LIMITED',
      retryable: true,
    })
  })

  it('classifies a 5xx as retryable', async () => {
    mockMetaResponse(500, { error: { message: 'Server error', code: 1 } })
    await expect(adapter.sendMessage(outboundMessage('facebook'), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_UNAVAILABLE',
      retryable: true,
    })
  })

  it('treats a 2xx with an unparseable body as sent (at-least-once)', async () => {
    const fetchFn = mockMetaTextResponse(200, 'ok')
    const result = await adapter.sendMessage(outboundMessage('facebook'), TOKEN)
    expect(result).toEqual({ ok: true, providerMessageId: null })
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })
})

describe('Meta tenant scoping contract', () => {
  const ig = new InstagramAdapter()
  const fb = new FacebookAdapter()

  it('never forwards tenant, connection, or identity identifiers to the Graph API (Instagram)', async () => {
    const fetchFn = mockMetaResponse(200, { message_id: 'ig-x' })
    const message = outboundMessage('instagram', {
      externalConversationId: 'igi-555',
      id: 'out-1',
      channelIdentityId: 'chid-1',
      metadata: {
        outbound: { accountId: 'ACCOUNT_ID' },
        businessId: 'b-1',
        connectionId: 'conn-1',
      },
    })

    const result = await ig.sendMessage(message, TOKEN)

    expect(result).toEqual({ ok: true, providerMessageId: 'ig-x' })
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe(`${META_GRAPH_BASE_URL}/ACCOUNT_ID/messages`)
    const serialized = JSON.stringify(init)
    expect(serialized).not.toContain('b-1')
    expect(serialized).not.toContain('conn-1')
    expect(serialized).not.toContain('chid-1')
    expect(serialized).not.toContain('out-1')
    expect(jsonBodyOf(fetchFn.mock.calls[0])).toEqual({ recipient: { id: 'igi-555' }, message: { text: 'Hello from Qotan' } })
  })

  it('never forwards tenant, connection, or identity identifiers to the Graph API (Facebook)', async () => {
    const fetchFn = mockMetaResponse(200, { message_id: 'fb-x' })
    const message = outboundMessage('facebook', {
      externalConversationId: 'fbuser-9',
      id: 'out-2',
      channelIdentityId: 'chid-2',
      metadata: {
        outbound: { accountId: 'ACCOUNT_ID' },
        businessId: 'b-1',
        connectionId: 'conn-1',
      },
    })

    const result = await fb.sendMessage(message, TOKEN)

    expect(result).toEqual({ ok: true, providerMessageId: 'fb-x' })
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe(`${META_GRAPH_BASE_URL}/ACCOUNT_ID/messages`)
    const serialized = JSON.stringify(init)
    expect(serialized).not.toContain('b-1')
    expect(serialized).not.toContain('conn-1')
    expect(serialized).not.toContain('chid-2')
    expect(serialized).not.toContain('out-2')
    expect(jsonBodyOf(fetchFn.mock.calls[0])).toEqual({ recipient: { id: 'fbuser-9' }, message: { text: 'Hello from Qotan' } })
  })
})

describe('readMetaAccountId', () => {
  it('reads a string account id from server metadata only', () => {
    expect(readMetaAccountId(outboundMessage('whatsapp'))).toBe('ACCOUNT_ID')
    expect(readMetaAccountId(outboundMessage('whatsapp', { metadata: { outbound: { accountId: 123 } } }))).toBeNull()
    expect(readMetaAccountId(outboundMessage('whatsapp', { metadata: { outbound: {} } }))).toBeNull()
    expect(readMetaAccountId(outboundMessage('whatsapp', { metadata: undefined }))).toBeNull()
  })
})
