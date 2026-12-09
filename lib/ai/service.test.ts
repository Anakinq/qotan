import { describe, expect, it, vi } from 'vitest'

import {
  AiDisabledError,
  AiNotConfiguredError,
  AiPlanLimitError,
  AiPlanUnavailableError,
  AiRateLimitedError,
  runAgentTurn,
  type AgentTurnContext,
} from '@/lib/ai/service'
import { AiProviderError, type AiProvider, type AiProviderResult } from '@/lib/ai/types'
import { NotFoundError, AppError } from '@/lib/errors'
import { createConversationRateLimiter } from '@/lib/ai/rate-limit'
import type { SupabaseClient } from '@supabase/supabase-js'

interface FakeDb {
  conversation: { id: string; business_id: string; status: string; customer_id: string | null } | null
  settings: {
    business_id: string
    enabled: boolean
    agent_name: string
    greeting: string
    tone: string
    instructions: string | null
    reply_mode?: 'auto' | 'approval' | 'off'
  } | null
  history: { role: string; content: string; created_at: string }[]
  businessName: string | null
  profile: Record<string, unknown> | null
  faqs: unknown[]
  policies: unknown[]
  openStatus: Record<string, unknown>
  delivery: Record<string, unknown> | null
  customer: { id: string; name: string } | null
  order: Record<string, unknown> | null
  topicRules: { rule_type: 'always_handoff' | 'never_discuss'; topic: string }[]
}

function fakeSupabase(
  db: FakeDb,
  onInsert?: (table: string, payload: Record<string, unknown>) => { data: { id: string } | null; error: { message: string } | null },
): SupabaseClient {
  class Chain {
    private mode: 'query' | 'insert' = 'query'
    private insertPayload: Record<string, unknown> = {}
    private filters: Record<string, string> = {}

    constructor(private readonly table: string) {}

    select() {
      return this
    }
    eq(key: string, value: string) {
      this.filters[key] = value
      return this
    }
    or() {
      return this
    }
    order() {
      return this
    }
    limit() {
      return this
    }
    range() {
      return this
    }
    is() {
      return this
    }
    in() {
      return this
    }
    insert(payload: Record<string, unknown>) {
      const chain = new Chain(this.table)
      chain.mode = 'insert'
      chain.insertPayload = payload
      return chain
    }
    async maybeSingle() {
      if (this.mode === 'insert') return this.single()
      return { data: this.lookup() ?? null, error: null }
    }
    async single() {
      if (this.mode === 'insert') {
        if (onInsert) return onInsert(this.table, this.insertPayload)
        return { data: { id: 'inserted' }, error: null }
      }
      return { data: this.lookup() ?? null, error: null }
    }
    private lookup() {
      switch (this.table) {
        case 'ai_conversations':
          if (db.conversation && this.filters.business_id && db.conversation.business_id !== this.filters.business_id) return null
          if (db.conversation && this.filters.id && db.conversation.id !== this.filters.id) return null
          return db.conversation
        case 'ai_agent_settings':
          return db.settings
        case 'ai_messages':
          return db.history
        case 'ai_topic_rules':
          return db.topicRules?.filter(r =>
            (!this.filters.rule_type || r.rule_type === this.filters.rule_type) &&
            (!this.filters.topic || r.topic.toLowerCase().includes(this.filters.topic.toLowerCase()))
          ) ?? []
        case 'businesses':
          return db.businessName ? { id: this.filters.id ?? 'b-1', name: db.businessName, slug: null, description: null } : null
        case 'business_profiles':
          return db.profile
        case 'business_faqs':
          return db.faqs
        case 'business_policies':
          return db.policies
        case 'business_delivery':
          return db.delivery
        case 'customers':
          return db.customer
        case 'orders':
          return db.order
        default:
          return null
      }
    }
  }

  return {
    from: (table: string) => new Chain(table),
    rpc: async () => ({ data: db.openStatus, error: null }),
  } as unknown as SupabaseClient
}

class FakeProvider implements AiProvider {
  readonly name = 'fake'
  calls = 0

  constructor(
    private readonly response: AiProviderResult,
    private readonly failures: AiProviderError[] = [],
  ) {}

  async generateResponse() {
    this.calls += 1
    const failure = this.failures.shift()
    if (failure) throw failure
    return this.response
  }
}

const baseDb: FakeDb = {
  conversation: { id: 'conv-1', business_id: 'b-1', status: 'open', customer_id: null },
  settings: {
    business_id: 'b-1',
    enabled: true,
    agent_name: 'Zuma',
    greeting: 'Hello!',
    tone: 'friendly',
    instructions: null,
    reply_mode: 'auto',
  },
  history: [{ role: 'user', content: 'Do you deliver?', created_at: '2026-01-01T00:00:00Z' }],
  businessName: 'Zuma Collections',
  profile: { description: 'Streetwear.', phone: '+2348000000000', address: 'Lagos', currency: 'NGN', timezone: 'Africa/Lagos' },
  faqs: [],
  policies: [],
  openStatus: { ok: true, open: true },
  delivery: null,
  customer: null,
  order: null,
  topicRules: [
    { rule_type: 'always_handoff', topic: 'refunds' },
    { rule_type: 'always_handoff', topic: 'complaints' },
    { rule_type: 'never_discuss', topic: 'politics' },
    { rule_type: 'never_discuss', topic: 'religion' },
  ],
}

function context(overrides: Partial<AgentTurnContext> = {}): AgentTurnContext {
  return {
    supabase: fakeSupabase(baseDb),
    admin: fakeSupabase(baseDb),
    userId: 'user-1',
    deps: {
      provider: new FakeProvider({ text: 'Yes, we deliver.', model: 'gpt-4o-mini', latencyMs: 500 }),
      modelConfig: { model: 'gpt-4o-mini', temperature: 0.4, maxTokens: 512, timeoutMs: 30_000, retryCount: 1 },
      historyLimit: 20,
      rateLimiter: createConversationRateLimiter({ capacity: 100, refillPerSecond: 100 }),
    },
    ...overrides,
  } as AgentTurnContext
}

describe('runAgentTurn orchestration', () => {
  it('runs a full turn and persists user + assistant messages', async () => {
    const inserts: Array<{ table: string; payload: Record<string, unknown> }> = []
    const memberClient = fakeSupabase(baseDb, (table, payload) => {
      inserts.push({ table, payload })
      return { data: { id: 'msg-user' }, error: null }
    })
    const adminClient = fakeSupabase(baseDb, (table, payload) => {
      inserts.push({ table, payload })
      return { data: { id: 'msg-assistant' }, error: null }
    })
    const provider = new FakeProvider({ text: '  Yes, we deliver nationwide.  ', model: 'gpt-4o-mini', latencyMs: 420 })

    const result = await runAgentTurn(
      { ...context(), supabase: memberClient, admin: adminClient, deps: { ...context().deps, provider } },
      { businessId: 'b-1', conversationId: 'conv-1', message: 'What do you recommend?' },
    )

    expect(result.userMessageId).toBe('msg-user')
    expect(result.assistantMessageId).toBe('msg-assistant')
    expect(result.response.text).toBe('Yes, we deliver nationwide.')

    const [userInsert, assistantInsert] = inserts
    const userPayload = userInsert.payload as unknown as { role: string; conversation_id: string }
    const assistantMetadata = (assistantInsert.payload.metadata ?? {}) as Record<string, unknown>
    expect(userPayload.role).toBe('user')
    expect(userPayload.conversation_id).toBe('conv-1')
    expect(assistantInsert.payload.role).toBe('assistant')
    expect(assistantMetadata.provider).toBe('fake')
    expect(assistantMetadata.model).toBe('gpt-4o-mini')
    expect(assistantMetadata.query_type).toBe('PRODUCT_RECOMMENDATION')
    expect(assistantMetadata.retrieval_latency_ms).toBeGreaterThanOrEqual(0)
    expect(assistantMetadata).not.toHaveProperty('apiKey')
    expect(assistantMetadata).not.toHaveProperty('authorization')
  })

  it('returns the verified source labels and query type to the caller', async () => {
    const db = { ...baseDb, delivery: { id: 'd1', delivery_available: true, delivery_fee: 1500, free_delivery_threshold: null, estimated_minutes: 45, notes: null } }
    const provider = new FakeProvider({ text: 'Yes, we deliver.', model: 'm', latencyMs: 10 })
    const result = await runAgentTurn(
      { ...context(), supabase: fakeSupabase(db), deps: { ...context().deps, provider } },
      { businessId: 'b-1', conversationId: 'conv-1', message: 'Do you deliver?' },
    )
    expect(result.queryType).toBe('DELIVERY_AVAILABILITY')
    expect(result.sources).toEqual(['business_delivery'])
  })

  it('records order intent metadata but never exposes order data without a verified customer', async () => {
    const provider = new FakeProvider({ text: 'Please verify your account.', model: 'm', latencyMs: 10 })
    const result = await runAgentTurn(
      { ...context(), supabase: fakeSupabase(baseDb), deps: { ...context().deps, provider } },
      { businessId: 'b-1', conversationId: 'conv-1', message: 'What is the status of my order QTN-20240715-00123?' },
    )
    expect(result.queryType).toBe('ORDER_STATUS')
    expect(result.sources).toEqual([])
  })

  it('includes an Order source when the conversation has a verified customer', async () => {
    const db: FakeDb = {
      ...baseDb,
      conversation: { id: 'conv-1', business_id: 'b-1', status: 'open', customer_id: 'c1' },
      customer: { id: 'c1', name: 'Ada' },
      order: {
        id: 'o1',
        order_number: 'QTN-20240715-00123',
        status: 'processing',
        payment_status: 'paid',
        total: 3500,
        currency: 'NGN',
        created_at: '2026-01-01T00:00:00Z',
      },
    }
    const provider = new FakeProvider({ text: 'Your order is being processed.', model: 'm', latencyMs: 10 })
    const result = await runAgentTurn(
      { ...context(), supabase: fakeSupabase(db), deps: { ...context().deps, provider } },
      { businessId: 'b-1', conversationId: 'conv-1', message: 'What is the status of my order QTN-20240715-00123?' },
    )
    expect(result.queryType).toBe('ORDER_STATUS')
    expect(result.sources).toContain('orders')
  })

  it('refuses a conversation from another business', async () => {
    const db = { ...baseDb, conversation: { id: 'conv-1', business_id: 'b-2', status: 'open', customer_id: null } }
    await expect(
      runAgentTurn({ ...context(), supabase: fakeSupabase(db) }, { businessId: 'b-1', conversationId: 'conv-1', message: 'hi' }),
    ).rejects.toThrow(NotFoundError)
  })

  it('rejects missing conversations', async () => {
    const db = { ...baseDb, conversation: null }
    await expect(
      runAgentTurn({ ...context(), supabase: fakeSupabase(db) }, { businessId: 'b-1', conversationId: 'conv-1', message: 'hi' }),
    ).rejects.toThrow(NotFoundError)
  })

  it('rejects turns when the agent is disabled', async () => {
    const db = { ...baseDb, settings: { ...baseDb.settings!, enabled: false } }
    await expect(
      runAgentTurn({ ...context(), supabase: fakeSupabase(db) }, { businessId: 'b-1', conversationId: 'conv-1', message: 'hi' }),
    ).rejects.toThrow(AiDisabledError)
  })

  it('defaults to enabled when no settings row exists', async () => {
    const db = { ...baseDb, settings: null }
    const provider = new FakeProvider({ text: 'ok', model: 'm', latencyMs: 10 })
    const result = await runAgentTurn(
      { ...context(), supabase: fakeSupabase(db), deps: { ...context().deps, provider } },
      // Non-deterministic query so the turn reaches the AI path.
      { businessId: 'b-1', conversationId: 'conv-1', message: 'What is the capital of France?' },
    )
    expect(result.response.text).toBe('ok')
  })

  it('fails gracefully when no provider is configured', async () => {
    const deps = { ...context().deps, provider: null }
    await expect(
      runAgentTurn(
        { ...context(), deps },
        { businessId: 'b-1', conversationId: 'conv-1', message: 'What is the capital of France?' },
      ),
    ).rejects.toThrow(AiNotConfiguredError)
  })

  it('blocks runaway calls at the rate limit', async () => {
    const rateLimiter = createConversationRateLimiter({ capacity: 1, refillPerSecond: 0 })
    rateLimiter.check('user-1:b-1')
    const deps = { ...context().deps, rateLimiter }
    await expect(
      runAgentTurn({ ...context(), deps }, { businessId: 'b-1', conversationId: 'conv-1', message: 'hi' }),
    ).rejects.toThrow(AiRateLimitedError)
  })

  it('blocks a turn when the plan gate denies it', async () => {
    const assertPlan = vi.fn(async () => ({
      allowed: false,
      resource: 'ai_messages' as const,
      planCode: 'starter',
      planName: 'Starter',
      limit: 3,
      current: 3,
      reason: 'limit_reached' as const,
      message: 'Upgrade to keep chatting.',
    }))
    const deps = { ...context().deps, assertPlan }

    await expect(
      runAgentTurn({ ...context(), deps }, { businessId: 'b-1', conversationId: 'conv-1', message: 'hi' }),
    ).rejects.toThrow(AiPlanLimitError)
    expect(assertPlan).toHaveBeenCalledWith(expect.anything(), 'b-1')
  })

  it('returns a temporary availability error when plan verification fails', async () => {
    const assertPlan = vi.fn(async () => ({
      allowed: false,
      resource: 'ai_messages' as const,
      planCode: null,
      planName: null,
      limit: null,
      current: 0,
      reason: 'check_failed' as const,
      message: 'Plan check unavailable',
    }))
    const deps = { ...context().deps, assertPlan }

    const error = await runAgentTurn(
      { ...context(), deps },
      { businessId: 'b-1', conversationId: 'conv-1', message: 'hi' },
    ).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(AiPlanUnavailableError)
    expect(error).toMatchObject({ statusCode: 503, code: 'AI_PLAN_UNAVAILABLE' })
  })

  it('runs the turn when the plan gate allows it', async () => {
    const assertPlan = vi.fn(async () => ({ allowed: true, resource: 'ai_messages' as const, planCode: 'starter', planName: 'Starter', limit: 3, current: 1 }))
    const deps = { ...context().deps, assertPlan }

    const result = await runAgentTurn(
      { ...context(), deps },
      { businessId: 'b-1', conversationId: 'conv-1', message: 'Do you deliver?' },
    )
    expect(result.response.text).toBeTruthy()
  })

  it('retries transient provider failures within the retry budget', async () => {
    const provider = new FakeProvider(
      { text: 'recovered', model: 'm', latencyMs: 30 },
      [new AiProviderError('rate_limit', 'busy', { retryable: true })],
    )
    const deps = { ...context().deps, provider }
    const result = await runAgentTurn(
      { ...context(), deps },
      { businessId: 'b-1', conversationId: 'conv-1', message: 'What is the capital of France?' },
    )
    expect(provider.calls).toBe(2)
    expect(result.response.text).toBe('recovered')
  })

  it('surfaces the user-message write failure without calling the provider', async () => {
    const memberClient = fakeSupabase(baseDb, () => ({ data: null, error: { message: 'insert blocked' } }))
    const provider = new FakeProvider({ text: 'should not run', model: 'm', latencyMs: 1 })
    await expect(
      runAgentTurn(
        { ...context(), supabase: memberClient, deps: { ...context().deps, provider } },
        { businessId: 'b-1', conversationId: 'conv-1', message: 'hi' },
      ),
    ).rejects.toThrow(AppError)
    expect(provider.calls).toBe(0)
  })
})
