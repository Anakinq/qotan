/**
 * Phase 4.3R — real web customer flow through the action engine.
 *
 * This suite proves that a web conversation bound to a server-verified customer
 * identity can safely drive the existing action engine end-to-end:
 *
 *   conversation (customer_id) -> runAgentTurn -> proposal -> confirmation ->
 *   execution via the Phase 2 RPCs -> deterministic reply + audit + action
 *   metadata.
 *
 * Only the AI provider and the database are faked. The identity propagation
 * layer is real: lib/ai/service reads the persisted conversation customer_id,
 * lib/actions/authorization enforces it, the executors re-resolve every
 * product/order reference scoped to (business, customer), and the mutation
 * RPCs are invoked with the verified identity. A customer can only ever act on
 * their own data; a conversation with no verified customer is refused with a
 * safe, deterministic reply.
 */

import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/audit', () => ({
  writeAuditLog: vi.fn(async () => {}),
}))

import { runAgentTurn, type AgentTurnContext } from '@/lib/ai/service'
import { createConversationRateLimiter } from '@/lib/ai/rate-limit'
import type { AiProvider, AiProviderResult } from '@/lib/ai/types'
import { aiMessageSendSchema } from '@/lib/validation/schemas'
import {
  createFakeSupabase,
  freshDb,
  orderRow,
  productRow,
  type FakeDatabase,
  type FakeRow,
} from '@/tests/helpers/fake-supabase-actions'

class FakeProvider implements AiProvider {
  readonly name = 'fake-web-customer'
  calls = 0

  constructor(private readonly response: AiProviderResult) {}

  async generateResponse() {
    this.calls += 1
    return this.response
  }
}

interface RpcCall {
  name: string
  args: Record<string, unknown>
}

function seedDb(): FakeDatabase {
  const db = freshDb()
  db.businesses = [{ id: 'b-1', name: 'Zuma Collections', slug: 'zuma', description: null }] as FakeRow[]
  db.products = [productRow()]
  db.customers = [
    { id: 'c-1', business_id: 'b-1', name: 'Ada' },
    { id: 'c-2', business_id: 'b-1', name: 'Bisi' },
    { id: 'c-foreign', business_id: 'b-9', name: 'Foreign' },
  ] as FakeRow[]
  db.orders = [
    orderRow({ id: 'o-2', customer_id: 'c-2', order_number: 'QTN-20260701-00002', status: 'pending', payment_status: 'unpaid', total: 2500, currency: 'NGN' }),
  ] as FakeRow[]
  return db
}

function rpcHandler(rpcCalls: RpcCall[]) {
  return (name: string, args: Record<string, unknown>) => {
    rpcCalls.push({ name, args })
    if (name === 'create_order') {
      return {
        data: { ok: true, order_id: 'o-new', order_number: 'QTN-20260701-00099', subtotal: 5000, discount: 0, total: 5000 },
        error: null,
      }
    }
    if (name === 'set_order_status') {
      return { data: { ok: true, order_id: args.p_order_id, from: 'pending', to: args.p_new_status }, error: null }
    }
    if (name === 'set_order_notes') {
      return { data: { ok: true, order_id: args.p_order_id }, error: null }
    }
    if (name === 'is_business_open') {
      return { data: { ok: true, open: true, timezone: 'Africa/Lagos', day_of_week: 3, local_time: '12:00', day_closed: false }, error: null }
    }
    return { data: { ok: true }, error: null }
  }
}

function context(
  db: FakeDatabase,
  provider: AiProvider,
  customerId: string | null,
  conversationId: string,
  rpcCalls: RpcCall[],
): AgentTurnContext {
  const handler = rpcHandler(rpcCalls)
  const member = createFakeSupabase(db, handler)
  const admin = createFakeSupabase(db, handler)
  db.ai_conversations = [
    { id: 'conv-1', business_id: 'b-1', status: 'open', customer_id: customerId },
    { id: 'conv-2', business_id: 'b-1', status: 'open', customer_id: 'c-1' },
  ] as FakeRow[]
  return {
    supabase: member,
    admin,
    userId: 'user-1',
    deps: {
      provider,
      modelConfig: { model: 'gpt-4o-mini', temperature: 0.4, maxTokens: 512, timeoutMs: 30_000, retryCount: 0 },
      historyLimit: 20,
      rateLimiter: createConversationRateLimiter({ capacity: 100, refillPerSecond: 100 }),
    },
  }
}

function pendingCreateOrder(overrides: Record<string, unknown> = {}): FakeRow {
  return {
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
    ...overrides,
  }
}

const createOrderAction = JSON.stringify({
  action: 'CREATE_ORDER',
  parameters: { items: [{ sku: 'SUYA-01', quantity: 2 }] },
})

describe('web customer identity -> action engine', () => {
  it('binds a verified web customer to the proposal and executes only for that customer', async () => {
    const db = seedDb()
    const rpcCalls: RpcCall[] = []
    const provider = new FakeProvider({
      text: `Great! I can place that order for you. <action>${createOrderAction}</action>`,
      model: 'gpt-4o-mini',
      latencyMs: 1,
    })
    const ctx = context(db, provider, 'c-1', 'conv-1', rpcCalls)

    const proposed = await runAgentTurn(ctx, { businessId: 'b-1', conversationId: 'conv-1', message: 'I want two suya' })

    expect(proposed.action?.name).toBe('CREATE_ORDER')
    expect(proposed.action?.status).toBe('proposed')
    expect(proposed.response.text).toContain('Shall I go ahead?')
    expect(proposed.response.text).not.toContain('Great!')
    expect(proposed.queryType).toBe('UNKNOWN')

    expect(db.action_requests).toHaveLength(1)
    expect(db.action_requests[0].customer_id).toBe('c-1')
    expect(db.action_requests[0].business_id).toBe('b-1')
    expect(db.action_requests[0].status).toBe('proposed')
    expect(rpcCalls.some((call) => call.name === 'create_order')).toBe(false)

    const confirmed = await runAgentTurn(ctx, { businessId: 'b-1', conversationId: 'conv-1', message: 'yes' })

    expect(provider.calls).toBe(1)
    expect(confirmed.action?.status).toBe('executed')
    expect(confirmed.response.text).toContain('QTN-20260701-00099')
    expect(confirmed.response.text).not.toContain('o-new')
    expect(confirmed.response.text).not.toContain('p-1')
    expect(confirmed.response.text).not.toContain('c-1')
    expect(confirmed.response.model).toBe('action-engine')

    const create = rpcCalls.find((call) => call.name === 'create_order')
    expect(create).toBeDefined()
    expect(create!.args.p_customer_id).toBe('c-1')
    expect(create!.args.p_business_id).toBe('b-1')
    expect(db.action_requests[0].status).toBe('executed')
    expect(db.action_requests[0].result?.orderNumber).toBe('QTN-20260701-00099')
  })

  it('refuses an action from a conversation with no verified customer, safely and deterministically', async () => {
    const db = seedDb()
    const rpcCalls: RpcCall[] = []
    const provider = new FakeProvider({
      text: `Placing it now. <action>${createOrderAction}</action>`,
      model: 'gpt-4o-mini',
      latencyMs: 1,
    })

    const result = await runAgentTurn(context(db, provider, null, 'conv-1', rpcCalls), {
      businessId: 'b-1',
      conversationId: 'conv-1',
      message: 'place an order',
    })

    expect(result.action?.status).toBe('failed')
    expect(result.response.text).toContain('verify your identity')
    expect(result.response.text).not.toContain('Placing it now')
    expect(db.action_requests).toHaveLength(0)
    expect(rpcCalls.some((call) => call.name === 'create_order')).toBe(false)
    expect(provider.calls).toBe(1)
  })

  it('never lets customer A cancel customer B\'s order', async () => {
    const db = seedDb()
    const rpcCalls: RpcCall[] = []
    const provider = new FakeProvider({
      text: 'Cancelling that now. <action>{"action":"CANCEL_ORDER","parameters":{"order_number":"QTN-20260701-00002"}}</action>',
      model: 'gpt-4o-mini',
      latencyMs: 1,
    })

    const result = await runAgentTurn(context(db, provider, 'c-1', 'conv-1', rpcCalls), {
      businessId: 'b-1',
      conversationId: 'conv-1',
      message: 'cancel order QTN-20260701-00002',
    })

    expect(result.action?.status).toBe('failed')
    expect(result.response.text).toContain("couldn't find that order")
    expect(rpcCalls.some((call) => call.name === 'set_order_status' && call.args.p_order_id === 'o-2')).toBe(false)
    expect(db.orders[0].status).toBe('pending')
    expect(db.action_requests).toHaveLength(1)
    expect(db.action_requests[0].status).toBe('failed')
  })

  it('never lets customer A update customer B\'s order notes', async () => {
    const db = seedDb()
    const rpcCalls: RpcCall[] = []
    const provider = new FakeProvider({
      text: 'Updating the note. <action>{"action":"UPDATE_ORDER","parameters":{"order_number":"QTN-20260701-00002","notes":"ring twice"}}</action>',
      model: 'gpt-4o-mini',
      latencyMs: 1,
    })

    const result = await runAgentTurn(context(db, provider, 'c-1', 'conv-1', rpcCalls), {
      businessId: 'b-1',
      conversationId: 'conv-1',
      message: 'add a note to QTN-20260701-00002',
    })

    expect(result.action?.status).toBe('failed')
    expect(result.response.text).toContain("couldn't find that order")
    expect(rpcCalls.some((call) => call.name === 'set_order_notes')).toBe(false)
    expect(db.action_requests).toHaveLength(1)
    expect(db.action_requests[0].status).toBe('failed')
  })

  it('cannot confirm another conversation\'s pending proposal', async () => {
    const db = seedDb()
    db.action_requests = [pendingCreateOrder()] as FakeRow[]
    const rpcCalls: RpcCall[] = []
    const provider = new FakeProvider({ text: 'Hello! What would you like to order today?', model: 'gpt-4o-mini', latencyMs: 1 })

    const result = await runAgentTurn(context(db, provider, 'c-1', 'conv-2', rpcCalls), {
      businessId: 'b-1',
      conversationId: 'conv-2',
      message: 'yes',
    })

    expect(result.action).toBeNull()
    expect(provider.calls).toBe(1)
    expect(db.action_requests[0].status).toBe('proposed')
    expect(rpcCalls.some((call) => call.name === 'create_order')).toBe(false)
  })

  it('ignores any customer identity supplied in the message body', () => {
    const parsed = aiMessageSendSchema.safeParse({ content: 'hello', customerId: 'c-9', externalCustomerId: 'z' })
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect('customerId' in parsed.data).toBe(false)
    expect('externalCustomerId' in parsed.data).toBe(false)
    expect(parsed.data.content).toBe('hello')
  })
})
