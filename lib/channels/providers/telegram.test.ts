import { describe, expect, it } from 'vitest'

import { normalizeTelegramUpdate, TELEGRAM_SECRET_TOKEN_HEADER, TelegramAdapter } from './telegram'
import type { WebhookPayload } from '@/lib/channels/types'

const SECRET = 'telegram-secret-token'

function payload(body: unknown): WebhookPayload {
  return { rawText: JSON.stringify(body), body, contentType: 'application/json' }
}

function update(body: Record<string, unknown> = {}) {
  return {
    update_id: 100001,
    message: {
      message_id: 7,
      from: { id: 123456789, is_bot: false, first_name: 'Ada', last_name: 'Lovelace', username: 'adalovelace' },
      chat: { id: 123456789, first_name: 'Ada', type: 'private', username: 'adalovelace' },
      date: 1715000000,
      text: 'Hello',
    },
    ...body,
  }
}

function webhookRequest(body: unknown, token: string | null = SECRET): Request {
  return new Request('https://qotan.test/api/webhooks/telegram?businessId=bus-1', {
    method: 'POST',
    headers: token === null ? {} : { [TELEGRAM_SECRET_TOKEN_HEADER]: token },
    body: JSON.stringify(body),
  })
}

describe('TelegramAdapter.verifyWebhook', () => {
  const adapter = new TelegramAdapter()

  it('accepts the correct secret token', async () => {
    await expect(adapter.verifyWebhook(webhookRequest(update()), payload(update()), SECRET)).resolves.toBeUndefined()
  })

  it('rejects a wrong secret token', async () => {
    await expect(adapter.verifyWebhook(webhookRequest(update(), 'wrong-token'), payload(update()), SECRET)).rejects.toMatchObject({
      code: 'CHANNEL_VERIFICATION_FAILED',
    })
  })

  it('rejects a missing secret token header', async () => {
    await expect(adapter.verifyWebhook(webhookRequest(update(), null), payload(update()), SECRET)).rejects.toMatchObject({
      code: 'CHANNEL_VERIFICATION_FAILED',
    })
  })

  it('fails closed when no secret is configured on the connection', async () => {
    await expect(adapter.verifyWebhook(webhookRequest(update()), payload(update()), null)).rejects.toMatchObject({
      code: 'CHANNEL_VERIFICATION_FAILED',
    })
  })
})

describe('normalizeTelegramUpdate', () => {
  it('normalizes a valid private text message', () => {
    const [message] = normalizeTelegramUpdate(update())
    expect(message).toMatchObject({
      channel: 'telegram',
      externalMessageId: 'tg:123456789:7',
      externalConversationId: '123456789',
      senderId: '123456789',
      senderName: 'Ada Lovelace',
      messageType: 'text',
      text: 'Hello',
      direction: 'inbound',
    })
    expect(message.timestamp).toBe('2024-05-06T12:53:20.000Z')
    expect((message.metadata as { telegram?: { chatType: string } }).telegram?.chatType).toBe('private')
  })

  it('ignores non-message updates safely', () => {
    expect(normalizeTelegramUpdate({ update_id: 1, edited_message: { message_id: 2 } })).toEqual([])
    expect(normalizeTelegramUpdate({ update_id: 1, channel_post: { message_id: 2 } })).toEqual([])
    expect(normalizeTelegramUpdate({ update_id: 1, callback_query: { id: 'q' } })).toEqual([])
    expect(normalizeTelegramUpdate({ update_id: 1 })).toEqual([])
  })

  it('ignores non-private chats safely', () => {
    const group = update({ message: { ...update().message, chat: { id: -1001, type: 'group', title: 'Team' } } })
    expect(normalizeTelegramUpdate(group)).toEqual([])
  })

  it('throws for a message missing the sender', () => {
    const { from: _from, ...rest } = update().message as Record<string, unknown> & { from: unknown }
    void _from
    const malformed = update({ message: rest })
    expect(() => normalizeTelegramUpdate(malformed)).toThrow(/missing required fields/)
  })

  it('throws for a message missing the message id', () => {
    const { message_id: _id, ...rest } = update().message as Record<string, unknown> & { message_id: unknown }
    void _id
    expect(() => normalizeTelegramUpdate(update({ message: rest }))).toThrow(/missing required fields/)
  })

  it('throws for a non-object message body', () => {
    expect(() => normalizeTelegramUpdate('garbage')).toThrow(/must be an object/)
  })

  it('maps an unsupported message type to unsupported', () => {
    const sticker = update({
      message: { ...update().message, sticker: { file_id: 'x' }, text: undefined },
    })
    const [message] = normalizeTelegramUpdate(sticker)
    expect(message.messageType).toBe('sticker')
    expect(message.text).toBeNull()
  })

  it('keeps a bot sender visible in metadata', () => {
    const bot = update({ message: { ...update().message, from: { id: 1, is_bot: true, first_name: 'Qotan' } } })
    const [message] = normalizeTelegramUpdate(bot)
    expect((message.metadata as { telegram?: { isBot: boolean } }).telegram?.isBot).toBe(true)
  })
})

describe('TelegramAdapter.normalizeInbound', () => {
  it('returns the normalized message through the adapter', async () => {
    const adapter = new TelegramAdapter()
    const [message] = await adapter.normalizeInbound(payload(update()), SECRET)
    expect(message.channel).toBe('telegram')
    expect(message.text).toBe('Hello')
  })

  it('returns an empty list for ignorable updates', async () => {
    const adapter = new TelegramAdapter()
    expect(await adapter.normalizeInbound(payload({ update_id: 1 }), SECRET)).toEqual([])
  })
})
