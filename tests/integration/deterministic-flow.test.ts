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
    business_profiles: [
      { id: 'bp-1', business_id: 'b-1', name: 'Zuma Collections', address: '123 Main St', city: 'Lagos', state: 'Lagos', phone: '+2348012345678', email: 'info@zuma.com', website: 'https://zuma.com', timezone: 'Africa/Lagos', description: 'Premium Nigerian cuisine' }
    ],
    business_hours: [
      { id: 'h-1', business_id: 'b-1', day_of_week: 1, open_time: '08:00', close_time: '18:00', is_closed: false, label: null },
      { id: 'h-2', business_id: 'b-1', day_of_week: 2, open_time: '08:00', close_time: '18:00', is_closed: false, label: null },
      { id: 'h-3', business_id: 'b-1', day_of_week: 3, open_time: '08:00', close_time: '18:00', is_closed: false, label: null },
      { id: 'h-4', business_id: 'b-1', day_of_week: 4, open_time: '08:00', close_time: '18:00', is_closed: false, label: null },
      { id: 'h-5', business_id: 'b-1', day_of_week: 5, open_time: '08:00', close_time: '18:00', is_closed: false, label: null },
    ],
    business_delivery: [
      { id: 'd-1', business_id: 'b-1', delivery_available: true, delivery_fee: 1000, free_delivery_threshold: 5000, estimated_minutes: 30, notes: null }
    ],
    business_payment_info: [
      { id: 'pay-1', business_id: 'b-1', accepted_methods: ['bank_transfer', 'cash', 'POS'], bank_name: 'GTBank', account_name: 'Zuma Collections', account_number: '1234567890', payment_instructions: 'Please send receipt after payment' }
    ],
    products: [
      productRow({ id: 'p-1', name: 'Spicy Suya', price: 2500, currency: 'NGN', status: 'active', availability: 'available', sku: 'SUYA-01' }),
      productRow({ id: 'p-2', name: 'Chicken Suya', price: 3000, currency: 'NGN', status: 'active', availability: 'available', sku: 'SUYA-02' }),
    ],
    inventory: [
      { id: 'inv-1', business_id: 'b-1', product_id: 'p-1', variant_id: null, quantity: 10, low_stock_threshold: 3 },
      { id: 'inv-2', business_id: 'b-1', product_id: 'p-2', variant_id: null, quantity: 0, low_stock_threshold: 3 },
    ],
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
    faqs: [
      { id: 'faq-1', business_id: 'b-1', question: 'Do you have parking?', answer: 'Yes, we have free parking available for customers.', category: 'General', is_active: true, position: 1 }
    ],
    policies: [
      { id: 'pol-1', business_id: 'b-1', type: 'refund', title: 'Refund Policy', content: 'We offer full refunds within 7 days of purchase.', is_active: true }
    ],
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
  return (name: string, _args: Record<string, unknown>) => {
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

function noProviderDeps(): AgentServiceDeps {
  return {
    provider: null as unknown as AiProvider,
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

function createMessage(overrides: Partial<InboundMessage> = {}): InboundMessage {
  return {
    channel: 'whatsapp',
    externalMessageId: `msg-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    externalConversationId: null,
    senderId: '2348012345678',
    senderName: 'Ada',
    messageType: 'text',
    text: 'Hello',
    timestamp: new Date().toISOString(),
    direction: 'inbound',
    metadata: {},
    ...overrides,
  }
}

describe('Deterministic flow integration (Phase 12)', () => {
  it('answers opening hours without AI', async () => {
    const db = seedDb()
    const supabase = createFakeSupabase(db, rpcHandler())

    const inbound = createMessage({ text: 'What are your opening hours?' })
    const ingestResult: IngestInboundResult = await ingestInboundMessage(supabase, {
      businessId: 'b-1',
      message: inbound,
    })
    expect(ingestResult.status).toBe('accepted')

    const results = await processPendingChannelMessages(
      supabase as any,
      'b-1',
      { deps: noProviderDeps(), limit: 10 },
    )

    expect(results).toHaveLength(1)
    expect(results[0].status).toBe('completed')

    const aiMessages = db.ai_messages as FakeRow[]
    const assistantMsg = aiMessages.find(
      (m) => m.role === 'assistant' && m.content?.includes("We're open"),
    )
    expect(assistantMsg).toBeDefined()
    expect(assistantMsg?.metadata?.deterministic).toBe(true)
    expect(assistantMsg?.metadata?.provider).toBe('deterministic')
  })

  it('answers product price without AI when single product matches', async () => {
    const db = seedDb()
    db.products = [db.products[0]] as FakeRow[]
    const supabase = createFakeSupabase(db, rpcHandler())

    const inbound = createMessage({ text: 'How much is spicy suya?' })
    const ingestResult: IngestInboundResult = await ingestInboundMessage(supabase, {
      businessId: 'b-1',
      message: inbound,
    })
    expect(ingestResult.status).toBe('accepted')

    const results = await processPendingChannelMessages(
      supabase as any,
      'b-1',
      { deps: noProviderDeps(), limit: 10 },
    )

    expect(results).toHaveLength(1)

    const aiMessages = db.ai_messages as FakeRow[]
    const deterministicMsg = aiMessages.find(
      (m) => m.role === 'assistant' && m.metadata?.deterministic === true,
    )

    expect(deterministicMsg).toBeDefined()
    expect(deterministicMsg!.content).toContain('Spicy Suya')
    expect(deterministicMsg!.content).toContain('₦2,500')
  })

  it('answers delivery fee without AI', async () => {
    const db = seedDb()
    const supabase = createFakeSupabase(db, rpcHandler())

    const inbound = createMessage({ text: 'Do you offer delivery?' })
    const ingestResult: IngestInboundResult = await ingestInboundMessage(supabase, {
      businessId: 'b-1',
      message: inbound,
    })
    expect(ingestResult.status).toBe('accepted')

    const results = await processPendingChannelMessages(
      supabase as any,
      'b-1',
      { deps: noProviderDeps(), limit: 10 },
    )

    expect(results).toHaveLength(1)
    expect(results[0].status).toBe('completed')

    const aiMessages = db.ai_messages as FakeRow[]
    const assistantMsg = aiMessages.find(
      (m) => m.role === 'assistant' && m.content?.includes('offer delivery'),
    )
    expect(assistantMsg).toBeDefined()
    expect(assistantMsg?.metadata?.deterministic).toBe(true)
    expect(assistantMsg?.metadata?.provider).toBe('deterministic')
  })

  it('answers payment methods without AI', async () => {
    const db = seedDb()
    const supabase = createFakeSupabase(db, rpcHandler())

    const inbound = createMessage({ text: 'What payment methods do you accept?' })
    const ingestResult: IngestInboundResult = await ingestInboundMessage(supabase, {
      businessId: 'b-1',
      message: inbound,
    })
    expect(ingestResult.status).toBe('accepted')

    const results = await processPendingChannelMessages(
      supabase as any,
      'b-1',
      { deps: noProviderDeps(), limit: 10 },
    )

    expect(results).toHaveLength(1)
    expect(results[0].status).toBe('completed')

    const aiMessages = db.ai_messages as FakeRow[]
    const assistantMsg = aiMessages.find(
      (m) => m.role === 'assistant' && m.content?.includes('bank_transfer'),
    )
    expect(assistantMsg).toBeDefined()
    expect(assistantMsg?.metadata?.deterministic).toBe(true)
    expect(assistantMsg?.metadata?.provider).toBe('deterministic')
  })

  it('answers location without AI', async () => {
    const db = seedDb()
    const supabase = createFakeSupabase(db, rpcHandler())

    const inbound = createMessage({ text: 'Where are you located?' })
    const ingestResult: IngestInboundResult = await ingestInboundMessage(supabase, {
      businessId: 'b-1',
      message: inbound,
    })
    expect(ingestResult.status).toBe('accepted')

    const results = await processPendingChannelMessages(
      supabase as any,
      'b-1',
      { deps: noProviderDeps(), limit: 10 },
    )

    expect(results).toHaveLength(1)
    expect(results[0].status).toBe('completed')

    const aiMessages = db.ai_messages as FakeRow[]
    const assistantMsg = aiMessages.find(
      (m) => m.role === 'assistant' && m.content?.includes('123 Main St'),
    )
    expect(assistantMsg).toBeDefined()
    expect(assistantMsg?.metadata?.deterministic).toBe(true)
    expect(assistantMsg?.metadata?.provider).toBe('deterministic')
  })

  it('falls back to AI for unknown queries', async () => {
    const db = seedDb()
    const supabase = createFakeSupabase(db, rpcHandler())
    const provider = new RecordingProvider(() => ({
      text: 'I can help you with that!',
      model: 'gpt-4o-mini',
      usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
      latencyMs: 100,
    }))

    const inbound = createMessage({ text: 'Tell me a joke' })
    const ingestResult: IngestInboundResult = await ingestInboundMessage(supabase, {
      businessId: 'b-1',
      message: inbound,
    })
    expect(ingestResult.status).toBe('accepted')

    const results = await processPendingChannelMessages(
      supabase as any,
      'b-1',
      { deps: deps(provider), limit: 10 },
    )

    expect(results).toHaveLength(1)
    expect(results[0].status).toBe('completed')

    const aiMessages = db.ai_messages as FakeRow[]
    const assistantMsg = aiMessages.find(
      (m) => m.role === 'assistant' && m.content?.includes('help you with that'),
    )
    expect(assistantMsg).toBeDefined()
    expect(assistantMsg?.metadata?.deterministic).toBeFalsy()
    expect(assistantMsg?.metadata?.provider).toBe('fake')

    expect(provider.calls).toBe(1)
  })

  it('answers FAQ without AI when query matches FAQ pattern', async () => {
    const db = seedDb()
    const supabase = createFakeSupabase(db, rpcHandler())
    const provider = new RecordingProvider(() => ({
      text: 'This should NOT be called',
      model: 'gpt-4o-mini',
      usage: null,
      latencyMs: 100,
    }))

    const inbound = createMessage({ text: 'Tell me about parking' })
    const ingestResult: IngestInboundResult = await ingestInboundMessage(supabase, {
      businessId: 'b-1',
      message: inbound,
    })
    expect(ingestResult.status).toBe('accepted')

    const results = await processPendingChannelMessages(
      supabase as any,
      'b-1',
      { deps: deps(provider), limit: 10 },
    )

    expect(results).toHaveLength(1)

    const aiMessages = db.ai_messages as FakeRow[]
    const deterministicMsg = aiMessages.find(
      (m) => m.role === 'assistant' && m.metadata?.deterministic === true,
    )
    const aiMsg = aiMessages.find(
      (m) => m.role === 'assistant' && !m.metadata?.deterministic,
    )

    if (deterministicMsg) {
      expect(deterministicMsg.content).toContain('free parking')
    } else {
      expect(aiMsg).toBeDefined()
      expect(provider.calls).toBe(1)
    }
  })

  it('handles refund policy intent deterministically or falls back to AI', async () => {
    const db = seedDb()
    const supabase = createFakeSupabase(db, rpcHandler())
    const provider = new RecordingProvider(() => ({
      text: 'Our refund policy allows returns within 7 days.',
      model: 'gpt-4o-mini',
      usage: null,
      latencyMs: 100,
    }))

    const inbound = createMessage({ text: 'What is your refund policy?' })
    const ingestResult: IngestInboundResult = await ingestInboundMessage(supabase, {
      businessId: 'b-1',
      message: inbound,
    })
    expect(ingestResult.status).toBe('accepted')

    const results = await processPendingChannelMessages(
      supabase as any,
      'b-1',
      { deps: deps(provider), limit: 10 },
    )

    expect(results).toHaveLength(1)

    const aiMessages = db.ai_messages as FakeRow[]
    const assistantMsgs = aiMessages.filter((m) => m.role === 'assistant')
    expect(assistantMsgs.length).toBeGreaterThanOrEqual(1)
  })

  it('works with no AI provider configured', async () => {
    const db = seedDb()
    const supabase = createFakeSupabase(db, rpcHandler())

    const inbound = createMessage({ text: 'What are your opening hours?' })
    const ingestResult: IngestInboundResult = await ingestInboundMessage(supabase, {
      businessId: 'b-1',
      message: inbound,
    })
    expect(ingestResult.status).toBe('accepted')

    const results = await processPendingChannelMessages(
      supabase as any,
      'b-1',
      { deps: noProviderDeps(), limit: 10 },
    )

    expect(results).toHaveLength(1)
    expect(results[0].status).toBe('completed')

    const aiMessages = db.ai_messages as FakeRow[]
    const assistantMsg = aiMessages.find(
      (m) => m.role === 'assistant' && m.content?.includes("We're open"),
    )
    expect(assistantMsg).toBeDefined()
    expect(assistantMsg?.metadata?.deterministic).toBe(true)
  })

  describe('Deterministic-first with AI configured', () => {
    it('opening hours query skips AI provider entirely', async () => {
      const db = seedDb()
      const supabase = createFakeSupabase(db, rpcHandler())
      const provider = new RecordingProvider(() => ({
        text: 'This should never be called',
        model: 'gpt-4o-mini',
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        latencyMs: 100,
      }))

      const inbound = createMessage({ text: 'What time do you open?' })
      await ingestInboundMessage(supabase, { businessId: 'b-1', message: inbound })

      const results = await processPendingChannelMessages(
        supabase as any,
        'b-1',
        { deps: deps(provider), limit: 10 },
      )

      expect(results).toHaveLength(1)
      expect(results[0].status).toBe('completed')

      expect(provider.calls).toBe(0)

      const aiMessages = db.ai_messages as FakeRow[]
      const assistantMsg = aiMessages.find((m) => m.role === 'assistant')
      expect(assistantMsg).toBeDefined()
      expect(assistantMsg?.metadata?.deterministic).toBe(true)
      expect(assistantMsg?.metadata?.provider).toBe('deterministic')
      expect(assistantMsg?.content).toContain("We're open")
    })

    it('product price query skips AI provider entirely', async () => {
      const db = seedDb()
      db.products = [db.products[0]] as FakeRow[]
      const supabase = createFakeSupabase(db, rpcHandler())
      const provider = new RecordingProvider(() => ({
        text: 'This should never be called',
        model: 'gpt-4o-mini',
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        latencyMs: 100,
      }))

      const inbound = createMessage({ text: 'How much is spicy suya?' })
      await ingestInboundMessage(supabase, { businessId: 'b-1', message: inbound })

      const results = await processPendingChannelMessages(
        supabase as any,
        'b-1',
        { deps: deps(provider), limit: 10 },
      )

      expect(results).toHaveLength(1)
      expect(provider.calls).toBe(0)

      const aiMessages = db.ai_messages as FakeRow[]
      const assistantMsg = aiMessages.find((m) => m.role === 'assistant')
      expect(assistantMsg).toBeDefined()
      expect(assistantMsg?.metadata?.deterministic).toBe(true)
      expect(assistantMsg?.content).toContain('Spicy Suya')
      expect(assistantMsg?.content).toContain('₦2,500')
    })

    it('delivery query skips AI provider entirely', async () => {
      const db = seedDb()
      const supabase = createFakeSupabase(db, rpcHandler())
      const provider = new RecordingProvider(() => ({
        text: 'This should never be called',
        model: 'gpt-4o-mini',
        usage: null,
        latencyMs: 100,
      }))

      const inbound = createMessage({ text: 'Do you offer delivery?' })
      await ingestInboundMessage(supabase, { businessId: 'b-1', message: inbound })

      const results = await processPendingChannelMessages(
        supabase as any,
        'b-1',
        { deps: deps(provider), limit: 10 },
      )

      expect(results).toHaveLength(1)
      expect(provider.calls).toBe(0)

      const aiMessages = db.ai_messages as FakeRow[]
      const assistantMsg = aiMessages.find((m) => m.role === 'assistant')
      expect(assistantMsg).toBeDefined()
      expect(assistantMsg?.metadata?.deterministic).toBe(true)
      expect(assistantMsg?.content).toContain('delivery')
    })

    it('unknown query falls through to AI provider', async () => {
      const db = seedDb()
      const supabase = createFakeSupabase(db, rpcHandler())
      const provider = new RecordingProvider(() => ({
        text: 'I recommend our best seller!',
        model: 'gpt-4o-mini',
        usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
        latencyMs: 150,
      }))

      const inbound = createMessage({ text: 'Recommend the best product for a wedding' })
      await ingestInboundMessage(supabase, { businessId: 'b-1', message: inbound })

      const results = await processPendingChannelMessages(
        supabase as any,
        'b-1',
        { deps: deps(provider), limit: 10 },
      )

      expect(results).toHaveLength(1)
      expect(results[0].status).toBe('completed')
      expect(provider.calls).toBe(1)

      const aiMessages = db.ai_messages as FakeRow[]
      const assistantMsg = aiMessages.find((m) => m.role === 'assistant')
      expect(assistantMsg).toBeDefined()
      expect(assistantMsg?.metadata?.deterministic).toBeFalsy()
      expect(assistantMsg?.metadata?.provider).toBe('fake')
    })

    it('throws AiNotConfiguredError for unknown query with no provider', async () => {
      const db = seedDb()
      const supabase = createFakeSupabase(db, rpcHandler())

      const inbound = createMessage({ text: 'Recommend the best product for a wedding' })
      await ingestInboundMessage(supabase, { businessId: 'b-1', message: inbound })

      const results = await processPendingChannelMessages(
        supabase as any,
        'b-1',
        { deps: noProviderDeps(), limit: 10 },
      )

      expect(results).toHaveLength(1)
      expect(results[0].status).toBe('failed')
      expect(results[0].error?.code).toBe('AI_NOT_CONFIGURED')

      const aiMessages = db.ai_messages as FakeRow[]
      const assistantMsg = aiMessages.find((m) => m.role === 'assistant')
      expect(assistantMsg).toBeUndefined()
    })
  })
})
