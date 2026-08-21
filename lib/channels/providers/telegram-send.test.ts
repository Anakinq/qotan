import { afterEach, describe, expect, it, vi } from 'vitest'

import { classifyTelegramError, extractTelegramMessageId, TELEGRAM_API_BASE_URL, TelegramAdapter } from './telegram'
import type { OutboundMessage } from '@/lib/channels/types'

const TOKEN = '123456:secret-token'

function telegramMessage(overrides: Partial<OutboundMessage> = {}): OutboundMessage {
  return {
    channel: 'telegram',
    conversationId: 'conv-1',
    externalConversationId: '101',
    text: 'Hello from Qotan',
    direction: 'outbound',
    ...overrides,
  }
}

function mockTelegramResponse(status: number, body: unknown) {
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

describe('TelegramAdapter.sendMessage', () => {
  const adapter = new TelegramAdapter()

  it('sends the formatted payload and returns the provider message id', async () => {
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 42 } })

    const result = await adapter.sendMessage(telegramMessage(), TOKEN)

    expect(result).toEqual({ ok: true, providerMessageId: '42' })
    expect(fetchFn).toHaveBeenCalledTimes(1)
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe(`${TELEGRAM_API_BASE_URL}/bot${TOKEN}/sendMessage`)
    expect((init as { method: string }).method).toBe('POST')
    expect(jsonBodyOf(fetchFn.mock.calls[0])).toEqual({ chat_id: '101', text: 'Hello from Qotan' })
  })

  it('fails closed when no bot token is configured', async () => {
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })
    await expect(adapter.sendMessage(telegramMessage(), null)).rejects.toMatchObject({
      code: 'OUTBOUND_NOT_CONFIGURED',
      retryable: false,
    })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('fails closed when the message has no recipient', async () => {
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })
    await expect(adapter.sendMessage(telegramMessage({ externalConversationId: null }), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_INVALID_RECIPIENT',
      retryable: false,
    })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('classifies an unknown chat as a permanent invalid recipient', async () => {
    mockTelegramResponse(400, { ok: false, error_code: 400, description: 'Bad Request: chat not found' })
    await expect(adapter.sendMessage(telegramMessage(), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_INVALID_RECIPIENT',
      retryable: false,
    })
  })

  it('classifies a rejected bot token as a permanent auth failure', async () => {
    mockTelegramResponse(401, { ok: false, error_code: 401, description: 'Unauthorized' })
    await expect(adapter.sendMessage(telegramMessage(), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_AUTH',
      retryable: false,
    })
  })

  it('classifies a rate limit as retryable', async () => {
    mockTelegramResponse(429, { ok: false, error_code: 429, description: 'Too Many Requests' })
    await expect(adapter.sendMessage(telegramMessage(), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_RATE_LIMITED',
      retryable: true,
    })
  })

  it('classifies a 5xx as retryable', async () => {
    mockTelegramResponse(502, { ok: false, error_code: 502, description: 'Bad Gateway' })
    await expect(adapter.sendMessage(telegramMessage(), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_UNAVAILABLE',
      retryable: true,
    })
  })

  it('classifies a network failure as retryable without leaking the token', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('ECONNRESET')
    })
    vi.stubGlobal('fetch', fetchFn)
    const error = (await adapter.sendMessage(telegramMessage(), TOKEN).catch((e: unknown) => e)) as Error
    expect(error).toMatchObject({ code: 'OUTBOUND_NETWORK', retryable: true })
    expect(error.message).not.toContain(TOKEN)
  })

  it('classifies a timeout as retryable', async () => {
    const fetchFn = vi.fn(async () => {
      throw Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })
    })
    vi.stubGlobal('fetch', fetchFn)
    await expect(adapter.sendMessage(telegramMessage(), TOKEN)).rejects.toMatchObject({
      code: 'OUTBOUND_TIMEOUT',
      retryable: true,
    })
  })
})

describe('extractTelegramMessageId / classifyTelegramError', () => {
  it('extracts a numeric message id from a success body', () => {
    expect(extractTelegramMessageId({ ok: true, result: { message_id: 7 } })).toBe('7')
    expect(extractTelegramMessageId({ ok: true })).toBeNull()
    expect(extractTelegramMessageId(null)).toBeNull()
  })

  it('falls through to HTTP status classification for other errors', () => {
    expect(classifyTelegramError(400, { ok: false, description: 'Bad Request: something else' }).code).toBe('OUTBOUND_INVALID_REQUEST')
    expect(classifyTelegramError(500, {}).code).toBe('OUTBOUND_UNAVAILABLE')
  })
})
