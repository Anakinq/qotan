import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/audit', () => ({
  writeAuditLog: vi.fn(async () => {}),
}))

import { createConversationRateLimiter } from '@/lib/ai/rate-limit'
import type { AgentServiceDeps } from '@/lib/ai/service'
import type { AiGenerateRequest, AiProvider, AiProviderResult } from '@/lib/ai/types'
import { processPendingChannelMessages } from '@/lib/channels/ai/bridge'
import { ingestInboundMessage } from '@/lib/channels/ingest'
import { processPendingChannelOutbound } from '@/lib/channels/outbound/bridge'
import { registerConcreteChannelAdapters } from '@/lib/channels/providers'
import type { ChannelType, InboundMessage } from '@/lib/channels/types'
import { createFakeSupabase, productRow, type FakeDatabase, type FakeRow } from '@/tests/helpers/fake-supabase-actions'

const TOKEN = 'integration-test-outbound-secret'

registerConcreteChannelAdapters()

function seedDb(channel: ChannelType = 'whatsapp'): FakeDatabase {
  const db = {
    businesses: [{ id: 'b-1', name: 'Zuma Collections', slug: null, description: null }],
    business_profiles: [],
    business_hours: [],
    business_delivery: [],
    business_payment_info: [],
    products: [productRow()],
    inventory: [],
    categories: [],
    customers: [{ id: 'c-1', business_id: 'b-1', name: 'Ada', phone: '+2348012345678' }],
    orders: [],
    faqs: [],
    policies: [],
    knowledge_documents: [],
    action_requests: [],
    ai_conversations: [],
    ai_messages: [],
    channel_connections: [
      {
        id: 'conn-1',
        business_id: 'b-1',
        channel,
        display_name: `Zuma ${channel}`,
        external_account_id: null,
        status: 'connected',
        enabled: true,
        config_metadata: {},
        webhook_secret_id: null,
        last_outbound_at: null,
      },
    ],
    channel_identities: [],
    channel_messages: [],
    channel_outbound_messages: [],
    integration_audit_logs: [],
  } as unknown as FakeDatabase
  return db
}

function rpcHandler() {
  return (name: string) => {
    if (name === 'get_channel_outbound_secret') {
      return { data: TOKEN, error: null }
    }
    if (name === 'is_business_open') {
      return { data: { ok: true, open: true, timezone: 'Africa/Lagos', day_of_week: 3, local_time: '12:00', day_closed: false }, error: null }
    }
    return { data: { ok: true }, error: null }
  }
}

function deps(provider: AiProvider): AgentServiceDeps {
  return {
    provider,
    modelConfig: { model: 'gpt-4o-mini', temperature: 0.4, maxTokens: 512, timeoutMs: 30_000, retryCount: 1 },
    historyLimit: 20,
    rateLimiter: createConversationRateLimiter({ capacity: 100, refillPerSecond: 100 }),
  }
}

class RecordingProvider implements AiProvider {
  readonly name = 'fake'
  calls = 0
  requests: AiGenerateRequest[] = []

  constructor(private readonly respond: () => AiProviderResult) {}

  async generateResponse(request: AiGenerateRequest): Promise<AiProviderResult> {
    this.calls += 1
    this.requests.push(request)
    return this.respond()
  }
}

function tgMessage(overrides: Partial<InboundMessage> = {}): InboundMessage {
  return {
    channel: 'telegram',
    externalMessageId: 'tg-msg-1',
    externalConversationId: '101',
    senderId: '101',
    senderName: 'Ada',
    messageType: 'text',
    text: 'where is my order',
    timestamp: '2026-08-01T10:00:00.000Z',
    direction: 'inbound',
    metadata: {},
    ...overrides,
  }
}

function waMessage(overrides: Partial<InboundMessage> = {}): InboundMessage {
  return {
    channel: 'whatsapp',
    externalMessageId: 'wa-msg-1',
    externalConversationId: '+2348012345678',
    senderId: '+2348012345678',
    senderName: 'Ada',
    messageType: 'text',
    text: 'where is my order',
    timestamp: '2026-08-01T10:00:00.000Z',
    direction: 'inbound',
    metadata: {},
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

/** Seed a directly-queued outbound row plus the rows the bridge re-verifies. */
function seedQueuedRow(db: FakeDatabase, overrides: Record<string, unknown> = {}): void {
  db.channel_identities.push({
    id: 'id-1',
    business_id: 'b-1',
    channel_connection_id: 'conn-1',
    channel: db.channel_connections[0].channel,
    external_user_id: db.channel_connections[0].channel === 'telegram' ? '101' : '+2348012345678',
  })
  db.ai_messages.push({
    id: 'am-1',
    business_id: 'b-1',
    conversation_id: 'conv-1',
    role: 'assistant',
    content: 'Hi!',
  })
  db.channel_outbound_messages.push({
    id: 'o-1',
    business_id: 'b-1',
    channel: db.channel_connections[0].channel,
    channel_connection_id: 'conn-1',
    channel_identity_id: 'id-1',
    conversation_id: 'conv-1',
    channel_message_id: 'cm-1',
    ai_message_id: 'am-1',
    external_recipient_id: db.channel_identities[0].external_user_id,
    message_type: 'text',
    text: 'Hi!',
    status: 'queued',
    attempt_count: 0,
    claimed_at: null,
    created_at: '2026-08-01T09:00:00.000Z',
    ...overrides,
  } as FakeRow)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('channel outbound end-to-end flow', () => {
  it('ingests → AI turn → enqueues → scheduled sweep delivers via Telegram', async () => {
    const db = seedDb('telegram')
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 42 } })
    const supabase = createFakeSupabase(db, rpcHandler())
    const provider = new RecordingProvider(() => ({ text: 'Your order is being prepared.', model: 'gpt-4o-mini', latencyMs: 1 }))

    await ingestInboundMessage(supabase, { businessId: 'b-1', message: tgMessage() })
    const results = await processPendingChannelMessages(supabase, 'b-1', { deps: deps(provider) })
    expect(results[0].status).toBe('completed')

    const queued = db.channel_outbound_messages.find((row) => row.status === 'queued')
    expect(queued).toBeTruthy()
    expect(queued!.channel).toBe('telegram')
    expect(queued!.external_recipient_id).toBe('101')
    expect(queued!.text).toBe('Your order is being prepared.')
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.outbound_queued')).toBe(true)

    await vi.waitFor(() => expect(db.channel_outbound_messages[0].status).toBe('sent'))

    expect(fetchFn).toHaveBeenCalledTimes(1)
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`)
    expect((init as { method: string }).method).toBe('POST')
    expect(jsonBodyOf(fetchFn.mock.calls[0])).toEqual({ chat_id: '101', text: 'Your order is being prepared.' })

    expect(db.channel_outbound_messages[0].external_message_id).toBe('42')
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.outbound_sent')).toBe(true)
    expect(db.channel_connections[0].last_outbound_at).toBeTruthy()
    expect(JSON.stringify(db.integration_audit_logs)).not.toContain(TOKEN)
  })

  it('delivers the assistant reply to WhatsApp through the Meta Graph API', async () => {
    const db = seedDb('whatsapp')
    db.channel_connections[0].external_account_id = 'PHONE_ID_1'
    const fetchFn = mockMetaResponse(200, { messages: [{ id: 'wamid.ABC' }] })
    const supabase = createFakeSupabase(db, rpcHandler())
    const provider = new RecordingProvider(() => ({ text: 'Your order is being prepared.', model: 'gpt-4o-mini', latencyMs: 1 }))

    await ingestInboundMessage(supabase, { businessId: 'b-1', message: waMessage() })
    await processPendingChannelMessages(supabase, 'b-1', { deps: deps(provider) })

    await vi.waitFor(() => expect(db.channel_outbound_messages[0].status).toBe('sent'))

    expect(fetchFn).toHaveBeenCalledTimes(1)
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe('https://graph.facebook.com/v21.0/PHONE_ID_1/messages')
    expect((init as { headers: Record<string, string> }).headers.Authorization).toBe(`Bearer ${TOKEN}`)
    expect(jsonBodyOf(fetchFn.mock.calls[0])).toEqual({
      messaging_product: 'whatsapp',
      to: '+2348012345678',
      type: 'text',
      text: { body: 'Your order is being prepared.' },
    })

    expect(db.channel_outbound_messages[0].external_message_id).toBe('wamid.ABC')
  })

  it('retries a retryable provider failure and delivers on the second attempt', async () => {
    const db = seedDb('telegram')
    mockTelegramResponse(500, { ok: false, error_code: 502, description: 'bad gateway' })
    const supabase = createFakeSupabase(db, rpcHandler())
    const provider = new RecordingProvider(() => ({ text: 'Please hold.', model: 'gpt-4o-mini', latencyMs: 1 }))

    await ingestInboundMessage(supabase, { businessId: 'b-1', message: tgMessage() })
    await processPendingChannelMessages(supabase, 'b-1', { deps: deps(provider) })

    await vi.waitFor(() => expect(db.channel_outbound_messages[0].status).toBe('failed'))
    expect(db.channel_outbound_messages[0].last_error).toMatchObject({ code: 'OUTBOUND_UNAVAILABLE', retryable: true, attempt: 1 })
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.outbound_failed')).toBe(true)

    mockTelegramResponse(200, { ok: true, result: { message_id: 9 } })
    const retried = await processPendingChannelOutbound(supabase, 'b-1', { now: new Date(Date.now() + 60_000) })

    expect(retried[0].status).toBe('sent')
    expect(db.channel_outbound_messages[0].attempt_count).toBe(2)
    expect(db.channel_outbound_messages[0].external_message_id).toBe('9')
  })

  it('an enqueue failure never rolls back a completed AI turn', async () => {
    const db = seedDb('telegram')
    const supabase = createFakeSupabase(
      db,
      rpcHandler(),
      undefined,
      (table) => (table === 'channel_outbound_messages' ? { error: { code: '23505', message: 'duplicate' } } : null),
    )
    const provider = new RecordingProvider(() => ({ text: 'Fine.', model: 'gpt-4o-mini', latencyMs: 1 }))

    await ingestInboundMessage(supabase, { businessId: 'b-1', message: tgMessage() })
    const results = await processPendingChannelMessages(supabase, 'b-1', { deps: deps(provider) })

    expect(results[0].status).toBe('completed')
    expect(db.channel_outbound_messages).toHaveLength(0)
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.ai_completed')).toBe(true)
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.outbound_queued')).toBe(false)
  })

  it('a disabled connection never delivers', async () => {
    const db = seedDb('telegram')
    db.channel_connections[0] = { ...db.channel_connections[0], enabled: false }
    seedQueuedRow(db)
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })
    const supabase = createFakeSupabase(db, rpcHandler())

    await processPendingChannelOutbound(supabase, 'b-1')

    expect(db.channel_outbound_messages[0].status).toBe('failed')
    expect(db.channel_outbound_messages[0].last_error).toMatchObject({ code: 'CHANNEL_DISABLED', retryable: false })
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.outbound_skipped')).toBe(true)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('exactly one delivery across two overlapping outbound sweeps', async () => {
    const db = seedDb('telegram')
    seedQueuedRow(db)
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 5 } })
    const supabase = createFakeSupabase(db, rpcHandler())

    const [first, second] = await Promise.all([
      processPendingChannelOutbound(supabase, 'b-1'),
      processPendingChannelOutbound(supabase, 'b-1'),
    ])

    expect([...first, ...second].filter((result) => result.status === 'sent')).toHaveLength(1)
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(db.channel_outbound_messages[0].status).toBe('sent')
  })

  it('an outbound sweep for one business never touches another business rows', async () => {
    const db = seedDb('telegram')
    db.channel_connections.push({
      id: 'conn-2',
      business_id: 'b-2',
      channel: 'telegram',
      display_name: 'Other Telegram',
      external_account_id: null,
      status: 'connected',
      enabled: true,
      config_metadata: {},
      webhook_secret_id: null,
    } as FakeRow)
    db.channel_identities.push(
      { id: 'id-1', business_id: 'b-1', channel_connection_id: 'conn-1', channel: 'telegram', external_user_id: '101' },
      { id: 'id-2', business_id: 'b-2', channel_connection_id: 'conn-2', channel: 'telegram', external_user_id: '202' },
    )
    db.ai_messages.push(
      { id: 'am-1', business_id: 'b-1', conversation_id: 'conv-1', role: 'assistant', content: 'Hi' },
      { id: 'am-2', business_id: 'b-2', conversation_id: 'conv-2', role: 'assistant', content: 'Hi' },
    )
    db.channel_outbound_messages.push(
      {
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
        text: 'Hi',
        status: 'queued',
        attempt_count: 0,
        claimed_at: null,
        created_at: '2026-08-01T09:00:00.000Z',
      },
      {
        id: 'o-2',
        business_id: 'b-2',
        channel: 'telegram',
        channel_connection_id: 'conn-2',
        channel_identity_id: 'id-2',
        conversation_id: 'conv-2',
        channel_message_id: 'cm-2',
        ai_message_id: 'am-2',
        external_recipient_id: '202',
        message_type: 'text',
        text: 'Hi',
        status: 'queued',
        attempt_count: 0,
        claimed_at: null,
        created_at: '2026-08-01T09:00:00.000Z',
      },
    )
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })
    const supabase = createFakeSupabase(db, rpcHandler())

    await processPendingChannelOutbound(supabase, 'b-1')

    expect(db.channel_outbound_messages.find((row) => row.business_id === 'b-1')!.status).toBe('sent')
    expect(db.channel_outbound_messages.find((row) => row.business_id === 'b-2')!.status).toBe('queued')
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })
})
