import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/audit', () => ({
  writeAuditLog: vi.fn(async () => {}),
}))

import { runAgentTurn, type AgentTurnContext } from '@/lib/ai/service'
import { createConversationRateLimiter } from '@/lib/ai/rate-limit'
import type { AiProvider, AiProviderResult } from '@/lib/ai/types'
import {
  createFakeSupabase,
  freshDb,
  productRow,
  type FakeDatabase,
  type FakeRow,
} from '@/tests/helpers/fake-supabase-actions'

class FakeProvider implements AiProvider {
  readonly name = 'fake'
  calls = 0

  constructor(private readonly response: AiProviderResult) {}

  async generateResponse() {
    this.calls += 1
    return this.response
  }
}

function seedDb(): FakeDatabase {
  const db = freshDb()
  db.businesses = [{ id: 'b-1', name: 'Zuma Collections', slug: null, description: null }] as FakeRow[]
  db.products = [productRow()]
  db.customers = [{ id: 'c-1', business_id: 'b-1', name: 'Ada' }] as FakeRow[]
  return db
}

function context(
  db: FakeDatabase,
  provider: AiProvider,
  customerId: string | null = 'c-1',
  onAssistantInsert?: (table: string, payload: Record<string, unknown>) => void,
): AgentTurnContext {
  const member = createFakeSupabase(db, (name, args) => {
    if (name === 'create_order') {
      return { data: { ok: true, order_id: 'o-new', order_number: 'QTN-20260701-00099', subtotal: 5000, discount: 0, total: 5000 }, error: null }
    }
    if (name === 'set_order_status') {
      return { data: { ok: true, order_id: args.p_order_id, from: 'pending', to: args.p_new_status }, error: null }
    }
    if (name === 'is_business_open') {
      return { data: { ok: true, open: true, timezone: 'Africa/Lagos', day_of_week: 3, local_time: '12:00', day_closed: false }, error: null }
    }
    return { data: { ok: true }, error: null }
  })
  const admin = createFakeSupabase(
    db,
    (name, args) => {
      if (name === 'is_business_open') return { data: { ok: true, open: true }, error: null }
      if (name === 'create_order') {
        return { data: { ok: true, order_id: 'o-new', order_number: 'QTN-20260701-00099', subtotal: 5000, discount: 0, total: 5000 }, error: null }
      }
      if (name === 'set_order_status') {
        return { data: { ok: true, order_id: args.p_order_id, from: 'pending', to: args.p_new_status }, error: null }
      }
      return { data: { ok: true }, error: null }
    },
    onAssistantInsert,
  )
  db.ai_conversations = [{ id: 'conv-1', business_id: 'b-1', status: 'open', customer_id: customerId }] as FakeRow[]
  return {
    supabase: member,
    admin,
    userId: 'user-1',
    deps: {
      provider,
      modelConfig: { model: 'gpt-4o-mini', temperature: 0.4, maxTokens: 512, timeoutMs: 30_000, retryCount: 1 },
      historyLimit: 20,
      rateLimiter: createConversationRateLimiter({ capacity: 100, refillPerSecond: 100 }),
    },
  }
}

describe('runAgentTurn with the action engine', () => {
  it('turns a CREATE_ORDER proposal into a confirmation prompt (never raw model text)', async () => {
    const db = seedDb()
    const provider = new FakeProvider({
      text: 'Great idea! <action>{"action":"CREATE_ORDER","parameters":{"items":[{"sku":"SUYA-01","quantity":2}]}}</action>',
      model: 'gpt-4o-mini',
      latencyMs: 100,
    })

    const result = await runAgentTurn(context(db, provider), { businessId: 'b-1', conversationId: 'conv-1', message: 'I want two suya' })

    expect(provider.calls).toBe(1)
    expect(result.action?.name).toBe('CREATE_ORDER')
    expect(result.action?.status).toBe('proposed')
    expect(result.response.text).toContain('Shall I go ahead?')
    expect(result.response.text).not.toContain('Great idea!')
    expect(result.response.model).toBe('gpt-4o-mini')
    expect(db.action_requests).toHaveLength(1)
    expect(db.action_requests[0].status).toBe('proposed')
  })

  it('confirms an executed order with a deterministic reply and no provider call', async () => {
    const db = seedDb()
    db.action_requests = [
      {
        id: 'ar-1',
        business_id: 'b-1',
        conversation_id: 'conv-1',
        customer_id: 'c-1',
        action: 'CREATE_ORDER',
        idempotency_key: 'k-1',
        parameters: { items: [{ sku: 'SUYA-01', quantity: 2 }] },
        parameters_hash: 'h',
        status: 'proposed',
        result: null,
        error: null,
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        executed_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ] as FakeRow[]
    const provider = new FakeProvider({ text: 'should not be called', model: 'm', latencyMs: 1 })

    const result = await runAgentTurn(context(db, provider), { businessId: 'b-1', conversationId: 'conv-1', message: 'yes' })

    expect(provider.calls).toBe(0)
    expect(result.action?.status).toBe('executed')
    expect(result.response.text).toContain('QTN-20260701-00099')
    expect(result.queryType).toBe('action.executed')
    expect(db.action_requests[0].status).toBe('executed')
  })

  it('declines a pending proposal without calling the provider', async () => {
    const db = seedDb()
    db.action_requests = [
      {
        id: 'ar-1',
        business_id: 'b-1',
        conversation_id: 'conv-1',
        customer_id: 'c-1',
        action: 'CREATE_ORDER',
        idempotency_key: 'k-1',
        parameters: { items: [{ sku: 'SUYA-01', quantity: 2 }] },
        parameters_hash: 'h',
        status: 'proposed',
        result: null,
        error: null,
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        executed_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ] as FakeRow[]
    const provider = new FakeProvider({ text: 'should not be called', model: 'm', latencyMs: 1 })

    const result = await runAgentTurn(context(db, provider), { businessId: 'b-1', conversationId: 'conv-1', message: 'no thanks' })

    expect(provider.calls).toBe(0)
    expect(result.action?.status).toBe('rejected')
    expect(db.action_requests[0].status).toBe('rejected')
  })

  it('never trusts a malformed action block and stores nothing', async () => {
    const db = seedDb()
    const provider = new FakeProvider({
      text: 'I have placed your order. <action>{not json}</action>',
      model: 'gpt-4o-mini',
      latencyMs: 100,
    })

    const result = await runAgentTurn(context(db, provider), { businessId: 'b-1', conversationId: 'conv-1', message: 'order a suya' })

    expect(provider.calls).toBe(1)
    expect(result.action?.status).toBe('failed')
    expect(result.response.text).toContain("I couldn't understand that request")
    expect(result.response.text).not.toContain('I have placed your order')
    expect(db.action_requests).toHaveLength(0)
  })

  it('auto-executes a no-confirmation UPDATE_ORDER', async () => {
    const db = seedDb()
    db.orders = [{ id: 'o-1', business_id: 'b-1', customer_id: 'c-1', order_number: 'QTN-20260701-00001', status: 'pending', payment_status: 'unpaid', total: 5000, currency: 'NGN' }] as FakeRow[]
    const provider = new FakeProvider({
      text: '<action>{"action":"UPDATE_ORDER","parameters":{"order_number":"QTN-20260701-00001","notes":"call on arrival"}}</action>',
      model: 'gpt-4o-mini',
      latencyMs: 100,
    })

    const result = await runAgentTurn(context(db, provider), { businessId: 'b-1', conversationId: 'conv-1', message: 'please add a note to my order' })

    expect(result.action?.status).toBe('executed')
    expect(result.response.text).toContain('QTN-20260701-00001')
    expect(db.action_requests[0].status).toBe('executed')
  })

  it('attaches the action payload to the assistant message metadata', async () => {
    const db = seedDb()
    const provider = new FakeProvider({ text: 'ok', model: 'm', latencyMs: 1 })
    const assistantInserts: Array<{ table: string; payload: Record<string, unknown> }> = []
    db.action_requests = [
      {
        id: 'ar-1',
        business_id: 'b-1',
        conversation_id: 'conv-1',
        customer_id: 'c-1',
        action: 'CREATE_ORDER',
        idempotency_key: 'k-1',
        parameters: { items: [{ sku: 'SUYA-01', quantity: 1 }] },
        parameters_hash: 'h',
        status: 'proposed',
        result: null,
        error: null,
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        executed_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ] as FakeRow[]

    const result = await runAgentTurn(
      context(db, provider, 'c-1', (table, payload) => {
        if (table === 'ai_messages') assistantInserts.push({ table, payload })
      }),
      { businessId: 'b-1', conversationId: 'conv-1', message: 'yes' },
    )

    expect(result.action?.status).toBe('executed')
    const assistant = assistantInserts.find((insert) => insert.payload.role === 'assistant')
    expect(assistant).toBeDefined()
    const metadata = assistant!.payload.metadata as Record<string, unknown>
    expect(metadata.action).toMatchObject({ name: 'CREATE_ORDER', status: 'executed' })
    expect(metadata.provider).toBe('action-engine')
  })
})
