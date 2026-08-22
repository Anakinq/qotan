import { describe, expect, it } from 'vitest'

import { runAgentTurn, AiNotConfiguredError, type AgentTurnContext } from '@/lib/ai/service'
import { createConversationRateLimiter } from '@/lib/ai/rate-limit'
import type { AiProvider, AiProviderResult } from '@/lib/ai/types'
import type { SupabaseClient } from '@supabase/supabase-js'

const BUSINESS_A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const BUSINESS_B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'

interface FixtureDb {
  conversation: Record<string, unknown> | null
  products: Record<string, unknown>[]
  inventory: Record<string, unknown>[]
}

class CountingProvider implements AiProvider {
  readonly name = 'counting-fake'
  calls = 0

  constructor(private readonly response: AiProviderResult) {}

  async generateResponse() {
    this.calls += 1
    return this.response
  }
}

function rowMatchesIlike(row: Record<string, unknown>, condition: string): boolean {
  const match = /^([a-z_]+)\.ilike\.(.+)$/i.exec(condition)
  if (!match) return false
  let needle = match[2]
  if (needle.startsWith('%')) needle = needle.slice(1)
  if (needle.endsWith('%')) needle = needle.slice(0, -1)
  needle = needle.replace(/\\(%|_)/g, '$1').toLowerCase()
  return String(row[match[1]] ?? '').toLowerCase().includes(needle)
}

function fakeSupabase(db: FixtureDb, businessId: string): SupabaseClient {
  class Chain {
    private scopedBusinessId: string | null = null
    private orCondition: string | null = null

    select() {
      return this
    }
    eq(key: string, value: string) {
      if (key === 'business_id') this.scopedBusinessId = value
      return this
    }
    or(conditions: string) {
      this.orCondition = conditions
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
    insert() {
      return this
    }
    async maybeSingle() {
      return { data: this.lookup() ?? null, error: null }
    }
    async single() {
      if (this.inserted) return { data: { id: 'msg-inserted' }, error: null }
      return { data: this.lookup() ?? null, error: null }
    }
    // Emulates RLS: tenant-owned tables only expose rows for the queried business,
    // and `.or()` ILIKE conditions are evaluated like PostgREST would.
    get data() {
      const value = this.lookup() ?? null
      if (this.table === 'products' || this.table === 'inventory') {
        if (!Array.isArray(value)) return []
        let rows = (value as Record<string, unknown>[]).filter(
          (row) => row.business_id === this.scopedBusinessId,
        )
        if (this.table === 'products' && this.orCondition) {
          const conditions = this.orCondition.split(',')
          rows = rows.filter((row) => conditions.some((condition) => rowMatchesIlike(row, condition)))
        }
        return rows
      }
      return value
    }
    get error() {
      return null
    }
    lookup() {
      switch (this.table) {
        case 'ai_conversations':
          return db.conversation
        case 'ai_agent_settings':
          return { business_id: businessId, enabled: true, agent_name: 'Zuma', greeting: 'Hello!', tone: 'friendly', instructions: null }
        case 'businesses':
          return { id: businessId, name: "Mama's Kitchen", slug: 'mamas-kitchen', description: null }
        case 'products':
          return db.products
        case 'inventory':
          return db.inventory
        case 'categories':
          return []
        case 'ai_messages':
          return []
        default:
          return null
      }
    }
    constructor(
      private readonly table: string,
      private readonly inserted = false,
    ) {}
  }

  // Mark inserted chains so single() returns an id after inserts.
  const originalFrom = (table: string) => new Chain(table)
  return {
    from(table: string) {
      const chain = originalFrom(table)
      const withInsertFlag = chain as unknown as { insert?: () => unknown }
      withInsertFlag.insert = () => new Chain(table, true)
      return chain
    },
    rpc: async () => ({ data: null, error: null }),
  } as unknown as SupabaseClient
}

function context(businessId: string, provider: AiProvider | null, db: FixtureDb = fixtureDb()): AgentTurnContext {
  return {
    supabase: fakeSupabase(db, businessId),
    admin: fakeSupabase(db, businessId),
    userId: 'user-1',
    deps: {
      provider,
      modelConfig: { model: 'test-model', temperature: 0.4, maxTokens: 512, timeoutMs: 30_000, retryCount: 1 },
      historyLimit: 20,
      rateLimiter: createConversationRateLimiter({ capacity: 100, refillPerSecond: 100 }),
    },
  } as AgentTurnContext
}

function fixtureDb(): FixtureDb {
  return {
    conversation: { id: 'conv-1', business_id: BUSINESS_A, status: 'open', customer_id: null },
    products: [
      {
        id: 'p1',
        business_id: BUSINESS_A,
        name: 'Jollof Rice',
        description: 'Smoky party jollof',
        sku: 'RIC-JOLLOF-1',
        price: 3500,
        currency: 'NGN',
        status: 'active',
        availability: 'available',
        category_id: null,
      },
    ],
    inventory: [{ product_id: 'p1', business_id: BUSINESS_A, quantity: 12, low_stock_threshold: 5 }],
  }
}

describe('deterministic-first turns make ZERO provider calls', () => {
  it.each([
    'Hello',
    'How much is Jollof Rice?',
    "What's the price of Jollof Rice?",
    'Do you have Jollof Rice?',
    'Is Jollof Rice available?',
  ])('%s → deterministic, zero AI calls', async (message) => {
    const provider = new CountingProvider({ text: 'SHOULD NOT BE CALLED', model: 'x', latencyMs: 1 })
    const result = await runAgentTurn(context(BUSINESS_A, provider), {
      businessId: BUSINESS_A,
      conversationId: 'conv-1',
      message,
    })

    expect(provider.calls).toBe(0)
    expect(result.response.model).toBe('deterministic-engine')
    expect(result.response.text).not.toContain('SHOULD NOT BE CALLED')
  })

  it('answers the product price from stored data', async () => {
    const provider = new CountingProvider({ text: 'nope', model: 'x', latencyMs: 1 })
    const result = await runAgentTurn(context(BUSINESS_A, provider), {
      businessId: BUSINESS_A,
      conversationId: 'conv-1',
      message: 'How much is Jollof Rice?',
    })
    expect(provider.calls).toBe(0)
    expect(result.queryType).toBe('PRODUCT_PRICE')
    expect(result.response.text).toContain('Jollof Rice')
    expect(result.response.text).toContain('₦3,500')
  })

  it('greets without any retrieval or AI call', async () => {
    const provider = new CountingProvider({ text: 'nope', model: 'x', latencyMs: 1 })
    const result = await runAgentTurn(context(BUSINESS_A, provider), {
      businessId: BUSINESS_A,
      conversationId: 'conv-1',
      message: 'Hello',
    })
    expect(provider.calls).toBe(0)
    expect(result.queryType).toBe('GREETING')
  })

  it('still escalates genuinely unknown requests to the provider', async () => {
    const provider = new CountingProvider({ text: 'The capital of France is Paris.', model: 'test-model', latencyMs: 5 })
    const result = await runAgentTurn(context(BUSINESS_A, provider), {
      businessId: BUSINESS_A,
      conversationId: 'conv-1',
      message: 'What is the capital of France?',
    })
    expect(provider.calls).toBe(1)
    expect(result.response.model).toBe('test-model')
  })

  it('throws AiNotConfiguredError for unknown requests when no provider exists', async () => {
    await expect(
      runAgentTurn(context(BUSINESS_A, null), {
        businessId: BUSINESS_A,
        conversationId: 'conv-1',
        message: 'What is the capital of France?',
      }),
    ).rejects.toThrow(AiNotConfiguredError)
  })

  it('never leaks Business A products into a Business B turn', async () => {
    const dbB = fixtureDb()
    dbB.conversation = { id: 'conv-b', business_id: BUSINESS_B, status: 'open', customer_id: null }
    dbB.products = [
      {
        id: 'b1',
        business_id: BUSINESS_B,
        name: 'Banga Soup',
        description: null,
        sku: null,
        price: 2500,
        currency: 'NGN',
        status: 'active',
        availability: 'available',
        category_id: null,
      },
    ]
    const provider = new CountingProvider({ text: 'escalated', model: 'test-model', latencyMs: 5 })
    const result = await runAgentTurn(context(BUSINESS_B, provider, dbB), {
      businessId: BUSINESS_B,
      conversationId: 'conv-b',
      message: 'How much is Jollof Rice?',
    })

    expect(result.response.text).not.toContain('₦3,500')
    expect(result.response.text).not.toContain('Jollof Rice costs')
    // Business B has no matching product: deterministic engine cannot answer,
    // so the AI fallback runs — but only with B's own context.
    expect(provider.calls).toBe(1)
  })
})
