import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/audit', () => ({
  writeAuditLog: vi.fn(async () => {}),
}))

import { createConversationRateLimiter } from '@/lib/ai/rate-limit'
import type { AgentServiceDeps } from '@/lib/ai/service'
import type { AiGenerateRequest, AiProvider, AiProviderResult } from '@/lib/ai/types'
import { processPendingChannelMessages } from '@/lib/channels/ai/bridge'
import { ingestInboundMessage } from '@/lib/channels/ingest'
import type { InboundMessage, IngestInboundResult } from '@/lib/channels/types'
import { createFakeSupabase, productRow, type FakeDatabase, type FakeRow } from '@/tests/helpers/fake-supabase-actions'

function seedDb(): FakeDatabase {
  const db = {
    businesses: [{ id: 'b-1', name: 'Zuma Collections', slug: null, description: null }],
    business_profiles: [],
    business_hours: [],
    business_delivery: [],
    business_payment_info: [],
    products: [productRow()],
    inventory: [],
    categories: [],
    customers: [{ id: 'c-1', business_id: 'b-1', name: 'Ada', phone: '2348012345678' }],
    orders: [
      {
        id: 'o-1',
        business_id: 'b-1',
        customer_id: 'c-1',
        order_number: 'QTN-20260701-00001',
        status: 'pending',
        payment_status: 'unpaid',
        total: 5000,
        currency: 'NGN',
        created_at: '2026-07-01T09:00:00.000Z',
      },
    ],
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
        channel: 'whatsapp',
        display_name: 'Zuma WhatsApp',
        external_account_id: null,
        status: 'connected',
        enabled: true,
        config_metadata: {},
        webhook_secret_id: null,
      },
    ],
    channel_identities: [],
    channel_messages: [],
    integration_audit_logs: [],
  } as unknown as FakeDatabase
  return db
}

function rpcHandler() {
  return (name: string, args: Record<string, unknown>) => {
    if (name === 'is_business_open') {
      return { data: { ok: true, open: true, timezone: 'Africa/Lagos', day_of_week: 3, local_time: '12:00', day_closed: false }, error: null }
    }
    if (name === 'create_order') {
      return { data: { ok: true, order_id: 'o-new', order_number: 'QTN-20260701-00099', subtotal: 2500, discount: 0, total: 2500 }, error: null }
    }
    if (name === 'set_order_status') {
      return { data: { ok: true, order_id: args.p_order_id, from: 'pending', to: args.p_new_status }, error: null }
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

const ACTION_BLOCK_CREATE_ORDER =
  'Great idea! <action>{"action":"CREATE_ORDER","parameters":{"items":[{"sku":"SUYA-01","quantity":2}]}}</action>'

function expectAccepted(ingest: IngestInboundResult): Extract<IngestInboundResult, { status: 'accepted' }> {
  if (ingest.status !== 'accepted') throw new Error(`expected accepted, got ${ingest.status}`)
  return ingest
}

describe('channel AI end-to-end flow', () => {
  it('ingests a WhatsApp message, auto-links the customer, and completes an AI turn', async () => {
    const db = seedDb()
    const supabase = createFakeSupabase(db, rpcHandler())
    const provider = new RecordingProvider(() => ({ text: 'Your order is being prepared.', model: 'gpt-4o-mini', latencyMs: 1 }))

    const ingest = expectAccepted(await ingestInboundMessage(supabase, { businessId: 'b-1', message: waMessage() }))

    const identity = db.channel_identities[0]
    expect(identity.customer_id).toBe('c-1')

    const results = await processPendingChannelMessages(supabase, 'b-1', { deps: deps(provider) })
    expect(results).toHaveLength(1)
    expect(results[0].status).toBe('completed')
    expect(provider.calls).toBe(1)

    const row = db.channel_messages[0]
    expect(row.ai_status).toBe('completed')
    expect(row.conversation_id).toBe(ingest.conversationId)

    const conversation = db.ai_conversations.find((c) => c.id === ingest.conversationId)!
    expect(conversation.customer_id).toBe('c-1')

    expect(db.ai_messages).toHaveLength(2)
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.ai_completed')).toBe(true)
  })

  it('a duplicate webhook delivery produces no second AI turn', async () => {
    const db = seedDb()
    const supabase = createFakeSupabase(db, rpcHandler())
    const provider = new RecordingProvider(() => ({ text: 'Your order is being prepared.', model: 'gpt-4o-mini', latencyMs: 1 }))

    await ingestInboundMessage(supabase, { businessId: 'b-1', message: waMessage() })
    await processPendingChannelMessages(supabase, 'b-1', { deps: deps(provider) })

    const duplicate = await ingestInboundMessage(supabase, { businessId: 'b-1', message: waMessage() })
    expect(duplicate.status).toBe('duplicate')

    const results = await processPendingChannelMessages(supabase, 'b-1', { deps: deps(provider) })
    expect(results).toHaveLength(0)
    expect(provider.calls).toBe(1)
  })

  it('an unverified sender gets general answers but never any action', async () => {
    const db = seedDb()
    const supabase = createFakeSupabase(db, rpcHandler())
    db.channel_connections.push({
      id: 'conn-2',
      business_id: 'b-1',
      channel: 'telegram',
      display_name: 'Zuma Telegram',
      external_account_id: null,
      status: 'connected',
      enabled: true,
      config_metadata: {},
      webhook_secret_id: null,
    } as FakeRow)

    const telegram: InboundMessage = {
      channel: 'telegram',
      externalMessageId: 'tg-1',
      externalConversationId: '101',
      senderId: '101',
      senderName: 'Stranger',
      messageType: 'text',
      text: 'I want two suya',
      timestamp: '2026-08-01T10:10:00.000Z',
      direction: 'inbound',
      metadata: {},
    }
    const ingest = expectAccepted(await ingestInboundMessage(supabase, { businessId: 'b-1', message: telegram }))
    expect(ingest.customerId).toBeNull()

    const provider = new RecordingProvider(() => ({ text: ACTION_BLOCK_CREATE_ORDER, model: 'gpt-4o-mini', latencyMs: 1 }))
    const results = await processPendingChannelMessages(supabase, 'b-1', { deps: deps(provider) })

    expect(results[0].status).toBe('completed')
    expect(provider.calls).toBe(1)
    expect(db.customers).toHaveLength(1)
    expect(db.action_requests).toHaveLength(0)
    const assistantMessages = db.ai_messages.filter((m) => m.role === 'assistant')
    expect(assistantMessages.at(-1)!.content).toContain('verify your identity')
  })
})
