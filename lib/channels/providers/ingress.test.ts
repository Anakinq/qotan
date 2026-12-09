import { createHmac } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import { handleWebhookGet, handleWebhookPost } from './ingress'
import { createFakeChannelClient, seedConnection } from '@/tests/helpers/fake-supabase-channels'

vi.mock('@/lib/channels/ai/bridge', () => ({
  processPendingChannelMessages: vi.fn().mockResolvedValue([]),
}))

const BUSINESS = 'bus-1'
const SECRET = 'verify-token'
const META_APP_SECRET = 'meta-app-secret'

function setup(
  channel: string,
  options: { secret?: string | null; metaAppSecret?: string | null; externalAccountId?: string | null } = {},
) {
  const { client } = createFakeChannelClient()
  const secretId = `vault-${channel}`
  client.store.secrets.set(secretId, options.secret ?? SECRET)
  const metaAppSecret = options.metaAppSecret === undefined && channel === 'whatsapp' ? META_APP_SECRET : options.metaAppSecret
  const metaAppSecretId = metaAppSecret ? `vault-meta-app-${channel}` : null
  if (metaAppSecret && metaAppSecretId) client.store.secrets.set(metaAppSecretId, metaAppSecret)
  const connection = seedConnection(client.store, {
    business_id: BUSINESS,
    channel,
    enabled: true,
    external_account_id: options.externalAccountId ?? null,
    webhook_secret_id: options.secret === null ? null : secretId,
    meta_app_secret_id: metaAppSecretId,
  })
  return { client, connection }
}

function telegramUpdate(updateId = 1) {
  return {
    update_id: updateId,
    message: {
      message_id: 7,
      from: { id: 123456789, is_bot: false, first_name: 'Ada' },
      chat: { id: 123456789, type: 'private', first_name: 'Ada' },
      date: 1715000000,
      text: 'Hello',
    },
  }
}

function telegramRequest(body: unknown, token: string | null = SECRET, businessId = BUSINESS): Request {
  const headers: Record<string, string> = {}
  if (token !== null) headers['x-telegram-bot-api-secret-token'] = token
  return new Request(`https://qotan.test/api/webhooks/telegram?businessId=${businessId}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

function whatsappBody(phoneNumberId: string) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '102290129340398',
        changes: [
          {
            value: {
              messaging_product: 'whatsapp',
              metadata: { phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: 'Ada' }, wa_id: '15550123456' }],
              messages: [
                { from: '15550123456', id: 'wamid.1', timestamp: '1715000000', type: 'text', text: { body: 'Hello' } },
              ],
            },
            field: 'messages',
          },
        ],
      },
    ],
  }
}

function whatsappRequest(body: unknown, signingSecret: string = META_APP_SECRET): Request {
  const rawText = JSON.stringify(body)
  const signature = `sha256=${createHmac('sha256', signingSecret).update(rawText).digest('hex')}`
  return new Request(`https://qotan.test/api/webhooks/whatsapp?businessId=${BUSINESS}`, {
    method: 'POST',
    headers: { 'x-hub-signature-256': signature },
    body: rawText,
  })
}

describe('handleWebhookPost — Telegram', () => {
  it('ingests a valid text message end to end', async () => {
    const { client } = setup('telegram')
    const result = await handleWebhookPost(client, 'telegram', BUSINESS, telegramRequest(telegramUpdate()))

    expect(result.status).toBe(200)
    expect(result.body).toEqual({ ok: true, handled: 1, accepted: 1 })
    expect(client.store.channelMessages).toHaveLength(1)
    expect(client.store.channelMessages[0].status).toBe('processed')
    expect(client.store.channelMessages[0].text).toBe('Hello')
    expect(client.store.auditLogs.some((log) => log.action === 'channel.message_received')).toBe(true)
  })

  it('never creates a customer for an unknown sender', async () => {
    const { client } = setup('telegram')
    await handleWebhookPost(client, 'telegram', BUSINESS, telegramRequest(telegramUpdate()))
    expect(client.store.customers).toHaveLength(0)
    expect(client.store.channelIdentities[0].customer_id).toBeNull()
    expect(client.store.conversations[0].customer_id).toBeNull()
  })

  it('rejects an invalid secret token without persisting anything', async () => {
    const { client } = setup('telegram')
    await expect(handleWebhookPost(client, 'telegram', BUSINESS, telegramRequest(telegramUpdate(), 'wrong-token'))).rejects.toMatchObject({
      code: 'CHANNEL_VERIFICATION_FAILED',
    })
    expect(client.store.channelMessages).toHaveLength(0)
    expect(client.store.channelIdentities).toHaveLength(0)
    expect(client.store.auditLogs.some((log) => log.action === 'channel.webhook_rejected')).toBe(true)
  })

  it('fails closed when the connection has no secret configured', async () => {
    const { client } = setup('telegram', { secret: null })
    await expect(handleWebhookPost(client, 'telegram', BUSINESS, telegramRequest(telegramUpdate()))).rejects.toMatchObject({
      code: 'CHANNEL_VERIFICATION_FAILED',
    })
    expect(client.store.channelMessages).toHaveLength(0)
  })

  it('dedupes a repeated delivery of the same message', async () => {
    const { client } = setup('telegram')
    const first = await handleWebhookPost(client, 'telegram', BUSINESS, telegramRequest(telegramUpdate()))
    const second = await handleWebhookPost(client, 'telegram', BUSINESS, telegramRequest(telegramUpdate()))

    expect(first.body.accepted).toBe(1)
    expect(second.body.accepted).toBe(0)
    expect(client.store.channelMessages).toHaveLength(1)
    expect(client.store.auditLogs.filter((log) => log.action === 'channel.message_duplicate')).toHaveLength(1)
  })

  it('records unsupported messages instead of dropping them', async () => {
    const { client } = setup('telegram')
    const sticker = { update_id: 1, message: { message_id: 8, from: { id: 1 }, chat: { id: 1, type: 'private' }, date: 1715000000, sticker: { file_id: 'x' } } }
    const result = await handleWebhookPost(client, 'telegram', BUSINESS, telegramRequest(sticker))
    expect(result.body.accepted).toBe(1)
    expect(client.store.channelMessages[0].status).toBe('unsupported')
    expect(client.store.auditLogs.some((log) => log.action === 'channel.message_unsupported')).toBe(true)
  })

  it('ignores non-message updates with a 200 and no writes', async () => {
    const { client } = setup('telegram')
    const result = await handleWebhookPost(client, 'telegram', BUSINESS, telegramRequest({ update_id: 1 }))
    expect(result.status).toBe(200)
    expect(result.body).toEqual({ ok: true, handled: 0, accepted: 0 })
    expect(client.store.channelMessages).toHaveLength(0)
  })
})

describe('handleWebhookPost — WhatsApp', () => {
  it('ingests a signed text message end to end', async () => {
    const { client } = setup('whatsapp')
    const body = whatsappBody('107961423147018')
    const result = await handleWebhookPost(client, 'whatsapp', BUSINESS, whatsappRequest(body))

    expect(result.status).toBe(200)
    expect(result.body.accepted).toBe(1)
    expect(client.store.channelMessages).toHaveLength(1)
    expect(client.store.channelMessages[0].status).toBe('processed')
  })

  it('rejects an invalid signature without persisting anything', async () => {
    const { client } = setup('whatsapp')
    await expect(handleWebhookPost(client, 'whatsapp', BUSINESS, whatsappRequest(whatsappBody('107961423147018'), 'wrong-secret'))).rejects.toMatchObject({
      code: 'CHANNEL_INPUT_INVALID',
    })
    expect(client.store.channelMessages).toHaveLength(0)
    expect(client.store.channelIdentities).toHaveLength(0)
    expect(client.store.auditLogs.some((log) => log.action === 'channel.webhook_rejected')).toBe(true)
  })

  it('does not use the GET verification token to validate POST signatures', async () => {
    const { client } = setup('whatsapp')
    await expect(
      handleWebhookPost(client, 'whatsapp', BUSINESS, whatsappRequest(whatsappBody('107961423147018'), SECRET)),
    ).rejects.toMatchObject({ code: 'CHANNEL_INPUT_INVALID' })
    expect(client.store.channelMessages).toHaveLength(0)
    expect(client.store.auditLogs.some((log) => (log.metadata as { reason?: string }).reason === 'verification_failed')).toBe(true)
  })

  it('fails closed when the Meta App Secret is missing even if a verify token is configured', async () => {
    const { client } = setup('whatsapp', { metaAppSecret: null })
    await expect(
      handleWebhookPost(client, 'whatsapp', BUSINESS, whatsappRequest(whatsappBody('107961423147018'))),
    ).rejects.toMatchObject({ code: 'CHANNEL_INPUT_INVALID' })
    expect(client.store.channelMessages).toHaveLength(0)
    expect(client.store.channelIdentities).toHaveLength(0)
  })

  it('rejects a payload for another tenant when the connection pins an account id', async () => {
    const { client } = setup('whatsapp', { externalAccountId: '107961423147018' })
    await expect(handleWebhookPost(client, 'whatsapp', BUSINESS, whatsappRequest(whatsappBody('OTHER_NUMBER_42')))).rejects.toMatchObject({
      code: 'CHANNEL_CONNECTION_MISMATCH',
      statusCode: 400,
    })
    expect(client.store.channelMessages).toHaveLength(0)
    expect(client.store.auditLogs.some((log) => (log.metadata as { reason?: string }).reason === 'tenant_mismatch')).toBe(true)
  })

  it('accepts a payload that matches the pinned account id', async () => {
    const { client } = setup('whatsapp', { externalAccountId: '107961423147018' })
    const result = await handleWebhookPost(client, 'whatsapp', BUSINESS, whatsappRequest(whatsappBody('107961423147018')))
    expect(result.body.accepted).toBe(1)
  })

  it('ignores non-message events (statuses) with a 200 and no writes', async () => {
    const { client } = setup('whatsapp')
    const body = {
      object: 'whatsapp_business_account',
      entry: [{ id: '1', changes: [{ value: { messaging_product: 'whatsapp', statuses: [{ id: 'wamid.X' }] }, field: 'statuses' }] }],
    }
    const result = await handleWebhookPost(client, 'whatsapp', BUSINESS, whatsappRequest(body))
    expect(result.body).toEqual({ ok: true, handled: 0, accepted: 0 })
    expect(client.store.channelMessages).toHaveLength(0)
  })
})

describe('handleWebhookPost — routing and isolation', () => {
  it('returns a 404 when no connection exists for the business', async () => {
    const { client } = createFakeChannelClient()
    await expect(handleWebhookPost(client, 'telegram', BUSINESS, telegramRequest(telegramUpdate()))).rejects.toMatchObject({
      code: 'CHANNEL_CONNECTION_NOT_FOUND',
      statusCode: 404,
    })
  })

  it('returns a 404 for an unknown channel', async () => {
    const { client } = setup('telegram')
    await expect(handleWebhookPost(client, 'nope', BUSINESS, telegramRequest(telegramUpdate()))).rejects.toMatchObject({
      code: 'CHANNEL_UNSUPPORTED',
      statusCode: 404,
    })
  })

  it('returns a 404 for a channel with no inbound adapter (email)', async () => {
    const { client } = setup('email')
    await expect(handleWebhookPost(client, 'email', BUSINESS, telegramRequest(telegramUpdate()))).rejects.toMatchObject({
      code: 'CHANNEL_UNSUPPORTED',
    })
  })

  it('is isolated per business — a connection for another business is not found', async () => {
    const { client } = createFakeChannelClient()
    const secretId = 'vault-other'
    client.store.secrets.set(secretId, SECRET)
    seedConnection(client.store, { business_id: 'other-bus', channel: 'telegram', enabled: true, webhook_secret_id: secretId })
    await expect(handleWebhookPost(client, 'telegram', BUSINESS, telegramRequest(telegramUpdate()))).rejects.toMatchObject({
      code: 'CHANNEL_CONNECTION_NOT_FOUND',
    })
  })

  it('rejects webhook ingress for a soft-deleted workspace', async () => {
    const { client } = setup('telegram')
    client.store.businesses[0].deleted_at = '2026-12-09T12:00:00.000Z'

    await expect(
      handleWebhookPost(client, 'telegram', BUSINESS, telegramRequest(telegramUpdate())),
    ).rejects.toMatchObject({ code: 'CHANNEL_CONNECTION_NOT_FOUND', statusCode: 404 })
    expect(client.store.channelMessages).toHaveLength(0)
  })

  it('does not let a valid secret for business B authenticate a request routed to business A', async () => {
    const { client } = createFakeChannelClient()
    client.store.secrets.set('vault-a', 'business-a-secret')
    client.store.secrets.set('vault-b', 'business-b-secret')
    seedConnection(client.store, {
      business_id: 'business-a',
      channel: 'telegram',
      enabled: true,
      webhook_secret_id: 'vault-a',
    })
    seedConnection(client.store, {
      business_id: 'business-b',
      channel: 'telegram',
      enabled: true,
      webhook_secret_id: 'vault-b',
    })

    await handleWebhookPost(
      client,
      'telegram',
      'business-b',
      telegramRequest(telegramUpdate(1), 'business-b-secret', 'business-b'),
    )

    await expect(
      handleWebhookPost(
        client,
        'telegram',
        'business-a',
        telegramRequest(telegramUpdate(2), 'business-b-secret', 'business-a'),
      ),
    ).rejects.toMatchObject({ code: 'CHANNEL_VERIFICATION_FAILED' })

    expect(client.store.channelMessages).toHaveLength(1)
    expect(client.store.channelMessages[0].business_id).toBe('business-b')
  })

  it('rejects a disabled channel connection (fail closed)', async () => {
    const { client } = createFakeChannelClient()
    const secretId = 'vault-disabled'
    client.store.secrets.set(secretId, SECRET)
    seedConnection(client.store, { business_id: BUSINESS, channel: 'telegram', enabled: false, webhook_secret_id: secretId })
    const result = await handleWebhookPost(client, 'telegram', BUSINESS, telegramRequest(telegramUpdate()))
    expect(result.status).toBe(200)
    expect(result.body.accepted).toBe(0)
    expect(client.store.channelMessages).toHaveLength(0)
  })
})

describe('handleWebhookGet — verification challenges', () => {
  it('echoes the hub challenge for a Meta channel with a valid verify token', async () => {
    const { client } = setup('whatsapp')
    const request = new Request(
      `https://qotan.test/api/webhooks/whatsapp?businessId=${BUSINESS}&hub.mode=subscribe&hub.verify_token=${SECRET}&hub.challenge=12345`,
    )
    const result = await handleWebhookGet(client, 'whatsapp', BUSINESS, request)
    expect(result.status).toBe(200)
    expect(result.raw).toBe('12345')
  })

  it('rejects a challenge with a wrong verify token', async () => {
    const { client } = setup('whatsapp')
    const request = new Request(
      `https://qotan.test/api/webhooks/whatsapp?businessId=${BUSINESS}&hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345`,
    )
    await expect(handleWebhookGet(client, 'whatsapp', BUSINESS, request)).rejects.toMatchObject({
      code: 'CHANNEL_VERIFICATION_FAILED',
    })
  })

  it('returns 405 for a channel that does not support challenges', async () => {
    const { client } = setup('telegram')
    const result = await handleWebhookGet(client, 'telegram', BUSINESS, new Request(`https://qotan.test/api/webhooks/telegram?businessId=${BUSINESS}`))
    expect(result.status).toBe(405)
  })

  it('fails closed when the connection has no secret', async () => {
    const { client } = setup('whatsapp', { secret: null })
    const request = new Request(
      `https://qotan.test/api/webhooks/whatsapp?businessId=${BUSINESS}&hub.mode=subscribe&hub.verify_token=${SECRET}&hub.challenge=12345`,
    )
    await expect(handleWebhookGet(client, 'whatsapp', BUSINESS, request)).rejects.toMatchObject({
      code: 'CHANNEL_VERIFICATION_FAILED',
    })
  })
})
