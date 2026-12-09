import { afterEach, describe, expect, it, vi } from 'vitest'

import { processChannelOutboundById, processPendingChannelOutbound } from '@/lib/channels/outbound/bridge'
import { registerConcreteChannelAdapters } from '@/lib/channels/providers'
import type { ChannelAdapter, InboundMessage, OutboundMessage, SendResult, WebhookPayload } from '@/lib/channels/types'
import { registerChannel } from '@/lib/channels/registry'
import { createFakeSupabase, type FakeDatabase, type FakeRow } from '@/tests/helpers/fake-supabase-actions'

const NOW = new Date('2026-08-01T12:00:00.000Z')
const TOKEN = 'secret-bot-token'

registerConcreteChannelAdapters()

class ThrowingWebAdapter implements ChannelAdapter {
  readonly channel = 'web' as const

  async verifyWebhook(_request: Request, _payload: WebhookPayload, _secret: string | null): Promise<void> {}

  async normalizeInbound(_payload: WebhookPayload, _secret: string | null): Promise<InboundMessage[]> {
    return []
  }

  formatOutbound(message: OutboundMessage): unknown {
    return { body: message.text }
  }

  async sendMessage(_message: OutboundMessage, _secret: string | null): Promise<SendResult> {
    throw new Error('boom')
  }
}

function outboundRow(overrides: Record<string, unknown> = {}): FakeRow {
  return {
    id: 'o-1',
    business_id: 'b-1',
    channel: 'telegram',
    channel_connection_id: 'conn-1',
    channel_identity_id: 'id-1',
    conversation_id: 'conv-1',
    channel_message_id: 'cm-1',
    ai_message_id: 'am-1',
    external_recipient_id: '101',
    message_type: 'text',
    text: 'Hello from Qotan',
    status: 'queued',
    attempt_count: 0,
    claimed_at: null,
    created_at: '2026-08-01T10:00:00.000Z',
    ...overrides,
  }
}

function seedDb(): FakeDatabase {
  return {
    businesses: [{ id: 'b-1', deleted_at: null }],
    channel_connections: [
      {
        id: 'conn-1',
        business_id: 'b-1',
        channel: 'telegram',
        display_name: 'Zuma Telegram',
        external_account_id: null,
        status: 'connected',
        enabled: true,
        config_metadata: {},
        last_outbound_at: null,
      },
    ],
    channel_identities: [
      { id: 'id-1', business_id: 'b-1', channel_connection_id: 'conn-1', channel: 'telegram', external_user_id: '101' },
    ],
    ai_messages: [
      { id: 'am-1', business_id: 'b-1', conversation_id: 'conv-1', role: 'assistant', content: 'Hello from Qotan' },
    ],
    channel_outbound_messages: [],
    integration_audit_logs: [],
  } as unknown as FakeDatabase
}

function admin(db: FakeDatabase, outboundSecret: string | null = TOKEN) {
  return createFakeSupabase(db, (name: string) => {
    if (name === 'get_channel_outbound_secret') return { data: outboundSecret, error: null }
    return { data: { ok: true }, error: null }
  })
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

describe('processPendingChannelOutbound', () => {
  it('does not claim or deliver queued messages for a tombstoned workspace', async () => {
    const db = seedDb()
    const business = db.businesses[0] as Record<string, unknown>
    business.deleted_at = '2026-08-01T11:00:00.000Z'
    db.channel_outbound_messages = [outboundRow()]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 42 } })

    const results = await processPendingChannelOutbound(admin(db), 'b-1')

    expect(results).toEqual([])
    expect(fetchFn).not.toHaveBeenCalled()
    expect((db.channel_outbound_messages[0] as Record<string, unknown>).status).toBe('queued')
  })

  it('delivers a queued Telegram message, marks sent, audits, and touches last_outbound_at', async () => {
    const db = seedDb()
    db.channel_outbound_messages = [outboundRow()]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 42 } })

    const results = await processPendingChannelOutbound(admin(db), 'b-1')

    expect(results[0].status).toBe('sent')
    expect(results[0].providerMessageId).toBe('42')

    const row = db.channel_outbound_messages[0]
    expect(row.status).toBe('sent')
    expect(row.external_message_id).toBe('42')
    expect(row.last_error).toBeNull()

    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.outbound_sent')).toBe(true)
    expect(db.channel_connections[0].last_outbound_at).toBeTruthy()

    expect(fetchFn).toHaveBeenCalledTimes(1)
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`)
    expect((init as { method: string }).method).toBe('POST')
    expect(jsonBodyOf(fetchFn.mock.calls[0])).toEqual({ chat_id: '101', text: 'Hello from Qotan' })
  })

  it('never leaks the outbound secret into audit metadata or error fields', async () => {
    const db = seedDb()
    db.channel_outbound_messages = [outboundRow()]
    mockTelegramResponse(200, { ok: true, result: { message_id: 42 } })

    await processPendingChannelOutbound(admin(db), 'b-1')

    const auditPayload = JSON.stringify(db.integration_audit_logs)
    expect(auditPayload).not.toContain(TOKEN)
    expect(JSON.stringify(db.channel_outbound_messages)).not.toContain(TOKEN)
  })

  it('skips a disabled connection without ever calling the provider', async () => {
    const db = seedDb()
    db.channel_connections[0] = { ...db.channel_connections[0], enabled: false }
    db.channel_outbound_messages = [outboundRow()]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })

    const results = await processPendingChannelOutbound(admin(db), 'b-1')

    expect(results[0].status).toBe('skipped')
    expect(results[0].error?.code).toBe('CHANNEL_DISABLED')
    expect(db.channel_outbound_messages[0].status).toBe('failed')
    expect(db.channel_outbound_messages[0].last_error.retryable).toBe(false)
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.outbound_skipped')).toBe(true)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('skips when the connection is missing', async () => {
    const db = seedDb()
    db.channel_connections = []
    db.channel_outbound_messages = [outboundRow()]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })

    const results = await processPendingChannelOutbound(admin(db), 'b-1')

    expect(results[0].status).toBe('skipped')
    expect(results[0].error?.code).toBe('CHANNEL_CONNECTION_NOT_FOUND')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('never delivers against a connection belonging to another business', async () => {
    const db = seedDb()
    db.channel_connections = [{ ...db.channel_connections[0], business_id: 'b-2' }]
    db.channel_outbound_messages = [outboundRow()]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })

    const results = await processPendingChannelOutbound(admin(db), 'b-1')

    expect(results[0].status).toBe('skipped')
    expect(results[0].error?.code).toBe('CHANNEL_CONNECTION_NOT_FOUND')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('skips when the recipient identity is missing', async () => {
    const db = seedDb()
    db.channel_identities = []
    db.channel_outbound_messages = [outboundRow()]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })

    const results = await processPendingChannelOutbound(admin(db), 'b-1')

    expect(results[0].status).toBe('skipped')
    expect(results[0].error?.code).toBe('IDENTITY_MISSING')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('skips when the identity no longer resolves to the queued recipient', async () => {
    const db = seedDb()
    db.channel_identities = [{ ...db.channel_identities[0], external_user_id: '999' }]
    db.channel_outbound_messages = [outboundRow()]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })

    const results = await processPendingChannelOutbound(admin(db), 'b-1')

    expect(results[0].status).toBe('skipped')
    expect(results[0].error?.code).toBe('IDENTITY_MISMATCH')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('skips when the assistant message is missing', async () => {
    const db = seedDb()
    db.ai_messages = []
    db.channel_outbound_messages = [outboundRow()]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })

    const results = await processPendingChannelOutbound(admin(db), 'b-1')

    expect(results[0].status).toBe('skipped')
    expect(results[0].error?.code).toBe('ASSISTANT_MESSAGE_MISSING')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('skips when the assistant message belongs to another conversation', async () => {
    const db = seedDb()
    db.ai_messages = [{ ...db.ai_messages[0], conversation_id: 'conv-2' }]
    db.channel_outbound_messages = [outboundRow()]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })

    const results = await processPendingChannelOutbound(admin(db), 'b-1')

    expect(results[0].status).toBe('skipped')
    expect(results[0].error?.code).toBe('ASSISTANT_MESSAGE_MISSING')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('skips when the linked message is not an assistant message', async () => {
    const db = seedDb()
    db.ai_messages = [{ ...db.ai_messages[0], role: 'user' }]
    db.channel_outbound_messages = [outboundRow()]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })

    const results = await processPendingChannelOutbound(admin(db), 'b-1')

    expect(results[0].status).toBe('skipped')
    expect(results[0].error?.code).toBe('ASSISTANT_MESSAGE_MISSING')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('skips an unregistered channel (email) with OUTBOUND_UNSUPPORTED and never fetches', async () => {
    const db = seedDb()
    db.channel_connections.push({
      id: 'conn-email',
      business_id: 'b-1',
      channel: 'email',
      display_name: 'Zuma Email',
      external_account_id: null,
      status: 'connected',
      enabled: true,
      config_metadata: {},
      last_outbound_at: null,
    })
    db.channel_identities.push({
      id: 'id-email',
      business_id: 'b-1',
      channel_connection_id: 'conn-email',
      channel: 'email',
      external_user_id: 'ada@example.com',
    })
    db.channel_outbound_messages = [
      outboundRow({
        id: 'o-email',
        channel: 'email',
        channel_connection_id: 'conn-email',
        channel_identity_id: 'id-email',
        external_recipient_id: 'ada@example.com',
      }),
    ]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })

    const results = await processPendingChannelOutbound(admin(db), 'b-1')

    expect(results[0].status).toBe('skipped')
    expect(results[0].error?.code).toBe('OUTBOUND_UNSUPPORTED')
    expect(db.channel_outbound_messages[0].last_error.retryable).toBe(false)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('fails permanently when no outbound credential is configured and never retries', async () => {
    const db = seedDb()
    db.channel_outbound_messages = [outboundRow()]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })

    const first = await processPendingChannelOutbound(admin(db, null), 'b-1')

    expect(first[0].status).toBe('failed')
    expect(first[0].error).toMatchObject({ code: 'OUTBOUND_NOT_CONFIGURED', retryable: false, attempt: 1 })
    expect(db.channel_outbound_messages[0].status).toBe('failed')
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.outbound_failed')).toBe(true)
    expect(fetchFn).not.toHaveBeenCalled()

    const again = await processPendingChannelOutbound(admin(db, null), 'b-1', { now: new Date(NOW.getTime() + 600_000) })
    expect(again).toHaveLength(0)
  })

  it('records a retryable provider failure and reclaims after the retry delay', async () => {
    const db = seedDb()
    db.channel_outbound_messages = [outboundRow()]
    mockTelegramResponse(500, { ok: false, error_code: 502, description: 'bad gateway' })

    const first = await processPendingChannelOutbound(admin(db), 'b-1', { now: NOW })

    expect(first[0].status).toBe('failed')
    expect(first[0].error).toMatchObject({ code: 'OUTBOUND_UNAVAILABLE', retryable: true, attempt: 1 })
    expect(db.channel_outbound_messages[0].last_error).toMatchObject({ code: 'OUTBOUND_UNAVAILABLE', retryable: true })

    mockTelegramResponse(200, { ok: true, result: { message_id: 99 } })
    const again = await processPendingChannelOutbound(admin(db), 'b-1', { now: new Date(NOW.getTime() + 31_000) })

    expect(again[0].status).toBe('sent')
    expect(db.channel_outbound_messages[0].attempt_count).toBe(2)
    expect(db.channel_outbound_messages[0].external_message_id).toBe('99')
  })

  it('records a permanent invalid-recipient failure that is never reclaimed', async () => {
    const db = seedDb()
    db.channel_outbound_messages = [outboundRow()]
    mockTelegramResponse(400, { ok: false, error_code: 400, description: 'Bad Request: chat not found' })

    const first = await processPendingChannelOutbound(admin(db), 'b-1', { now: NOW })

    expect(first[0].status).toBe('failed')
    expect(first[0].error).toMatchObject({ code: 'OUTBOUND_INVALID_RECIPIENT', retryable: false, attempt: 1 })

    const again = await processPendingChannelOutbound(admin(db), 'b-1', { now: new Date(NOW.getTime() + 600_000) })
    expect(again).toHaveLength(0)
  })

  it('marks an unexpected adapter error as a permanent delivery failure', async () => {
    registerChannel(new ThrowingWebAdapter())
    const db = seedDb()
    db.channel_connections.push({
      id: 'conn-web',
      business_id: 'b-1',
      channel: 'web',
      display_name: 'Site chat',
      external_account_id: null,
      status: 'connected',
      enabled: true,
      config_metadata: {},
      last_outbound_at: null,
    })
    db.channel_outbound_messages = [
      outboundRow({ id: 'o-web', channel: 'web', channel_connection_id: 'conn-web' }),
    ]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })

    const results = await processPendingChannelOutbound(admin(db), 'b-1')

    expect(results[0].status).toBe('failed')
    expect(results[0].error).toMatchObject({ code: 'OUTBOUND_DELIVERY_FAILED', retryable: false })
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('never processes another business rows', async () => {
    const db = seedDb()
    db.channel_outbound_messages = [outboundRow({ id: 'o-b2', business_id: 'b-2' })]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })

    const results = await processPendingChannelOutbound(admin(db), 'b-1')

    expect(results).toHaveLength(0)
    expect(db.channel_outbound_messages[0].status).toBe('queued')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('exactly one delivery across two overlapping sweepers', async () => {
    const db = seedDb()
    db.channel_outbound_messages = [outboundRow()]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 7 } })

    const [first, second] = await Promise.all([
      processPendingChannelOutbound(admin(db), 'b-1', { now: NOW }),
      processPendingChannelOutbound(admin(db), 'b-1', { now: NOW }),
    ])

    const statuses = [...first, ...second].map((result) => result.status)
    expect(statuses.filter((s) => s === 'sent')).toHaveLength(1)
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(db.channel_outbound_messages[0].status).toBe('sent')
  })
})

describe('processChannelOutboundById', () => {
  it('is idempotent: a second attempt after delivery returns not_claimed', async () => {
    const db = seedDb()
    db.channel_outbound_messages = [outboundRow()]
    mockTelegramResponse(200, { ok: true, result: { message_id: 42 } })

    const first = await processChannelOutboundById(admin(db), 'b-1', 'o-1')
    const second = await processChannelOutboundById(admin(db), 'b-1', 'o-1')

    expect(first.status).toBe('sent')
    expect(second.status).toBe('not_claimed')
    expect(db.channel_outbound_messages[0].attempt_count).toBe(1)
  })

  it('returns not_claimed for an unknown outbound id', async () => {
    const db = seedDb()
    const result = await processChannelOutboundById(admin(db), 'b-1', 'nope')
    expect(result.status).toBe('not_claimed')
  })
})

describe('operator outbound rows (Phase 4.4G inbox)', () => {
  function operatorRow(overrides: Record<string, unknown> = {}): FakeRow {
    return outboundRow({
      source: 'operator',
      ai_message_id: null,
      channel_message_id: null,
      ...overrides,
    })
  }

  it('delivers an operator row without any assistant transcript link', async () => {
    const db = seedDb()
    db.ai_messages = []
    db.channel_outbound_messages = [operatorRow()]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 5 } })

    const results = await processPendingChannelOutbound(admin(db), 'b-1')

    expect(results[0].status).toBe('sent')
    expect(db.channel_outbound_messages[0].status).toBe('sent')
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(
      db.integration_audit_logs.some(
        (entry) => entry.action === 'channel.outbound_sent' && entry.metadata?.source === 'operator',
      ),
    ).toBe(true)
  })

  it('still fails closed for operator rows: disabled connections are skipped', async () => {
    const db = seedDb()
    db.channel_connections[0] = { ...db.channel_connections[0], enabled: false }
    db.channel_outbound_messages = [operatorRow()]
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })

    const results = await processPendingChannelOutbound(admin(db), 'b-1')

    expect(results[0].status).toBe('skipped')
    expect(results[0].error?.code).toBe('CHANNEL_DISABLED')
    expect(db.channel_outbound_messages[0].status).toBe('failed')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('fails closed for operator rows missing the connection or identity', async () => {
    const noConnection = seedDb()
    noConnection.channel_connections = []
    noConnection.channel_outbound_messages = [operatorRow()]
    const missingConn = await processPendingChannelOutbound(admin(noConnection), 'b-1')
    expect(missingConn[0].status).toBe('skipped')
    expect(missingConn[0].error?.code).toBe('CHANNEL_CONNECTION_NOT_FOUND')

    const noIdentity = seedDb()
    noIdentity.channel_identities = []
    noIdentity.channel_outbound_messages = [operatorRow()]
    const missingId = await processPendingChannelOutbound(admin(noIdentity), 'b-1')
    expect(missingId[0].status).toBe('skipped')
    expect(missingId[0].error?.code).toBe('IDENTITY_MISSING')
  })
})
