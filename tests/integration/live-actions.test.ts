/**
 * Live-database integration tests for the Phase 4.3 action engine.
 *
 * These tests run against a real Supabase project that has
 * supabase/migrations/008_action_engine.sql applied. They are skipped unless
 * the environment variables below are provided, so the default `npm test` run
 * stays green without database credentials.
 *
 *   SUPABASE_TEST_URL            e.g. https://xyz.supabase.co
 *   SUPABASE_TEST_ANON_KEY       the project's anon / public key
 *   SUPABASE_TEST_SERVICE_ROLE   the project's service_role key (secret)
 *
 * The suite provisions its own businesses, members, auth users, products and
 * conversations through the service role, then drives the action engine
 * through real signed-in member sessions. Every business mutation still flows
 * through the Phase 2 RPCs (create_order / set_order_status / set_order_notes);
 * the engine's action_requests rows are the confirmation + idempotency state.
 *
 * Each test provisions its own conversation + customer so proposals, orders
 * and action_requests stay isolated per test.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

import { describe, expect, it, beforeAll, afterAll } from 'vitest'

import { confirmAction, handlePendingTurn, proposeAction } from '@/lib/actions/service'
import type { ActionContext, ActionRequestRowLike } from '@/lib/actions/types'
import type { AuditLogEntry } from '@/lib/audit'
import { runAgentTurn } from '@/lib/ai/service'
import { createConversationRateLimiter } from '@/lib/ai/rate-limit'
import type { AiGenerateRequest, AiProvider, AiProviderResult } from '@/lib/ai/types'

const TEST_URL = process.env.SUPABASE_TEST_URL
const TEST_ANON_KEY = process.env.SUPABASE_TEST_ANON_KEY
const TEST_SERVICE_ROLE = process.env.SUPABASE_TEST_SERVICE_ROLE

const run = Boolean(TEST_URL && TEST_ANON_KEY && TEST_SERVICE_ROLE)

const suffix = () => `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`

let admin: SupabaseClient
let ownerAClient: SupabaseClient
let ownerBClient: SupabaseClient

let businessA: { id: string }
let businessB: { id: string }
let userAId: string
let userBId: string

let productAId: string
let productASku: string
let productBSku: string

class FakeProvider implements AiProvider {
  readonly name = 'fake-live-actions'

  async generateResponse(_request: AiGenerateRequest): Promise<AiProviderResult> {
    return { text: 'Echo', model: 'fake-live-actions', latencyMs: 1 }
  }
}

function setupClient(key: string) {
  return createClient(TEST_URL!, key, { auth: { persistSession: false } })
}

async function signInAs(email: string, password: string): Promise<SupabaseClient> {
  const sessionSource = setupClient(TEST_ANON_KEY!)
  const { data, error } = await sessionSource.auth.signInWithPassword({ email, password })
  if (error || !data.session) throw new Error(`Failed to sign in ${email}: ${error?.message}`)
  const client = setupClient(TEST_ANON_KEY!)
  client.auth.setSession(data.session)
  return client
}

async function newCustomer(): Promise<string> {
  const { data, error } = await admin
    .from('customers')
    .insert({ business_id: businessA.id, name: `Action Customer ${suffix()}`, status: 'active' })
    .select('id')
    .single()
  if (error || !data) throw new Error(`Failed to create customer: ${error?.message}`)
  return data.id
}

async function newConversation(customerId: string): Promise<string> {
  const { data, error } = await ownerAClient
    .from('ai_conversations')
    .insert({ business_id: businessA.id, status: 'open', title: 'Live action conversation', customer_id: customerId })
    .select('id')
    .single()
  if (error || !data) throw new Error(`Failed to create conversation: ${error?.message}`)
  return data.id
}

async function rpcCreateOrderFor(customerId: string, quantity: number, notes: string | null) {
  const { data, error } = await ownerAClient.rpc('create_order', {
    p_business_id: businessA.id,
    p_customer_id: customerId,
    p_items: [{ product_id: productAId, quantity }],
    p_discount: 0,
    p_notes: notes,
    p_currency: 'NGN',
  })
  if (error || !data.ok) throw new Error(`create_order failed: ${error?.message ?? data?.error}`)
  return data as { order_id: string; order_number: string; total: number }
}

describe.skipIf(!run)('live database — action engine (Phase 4.3)', () => {
  beforeAll(async () => {
    admin = setupClient(TEST_SERVICE_ROLE!)
    const stamp = suffix()

    const created: Record<string, { id: string; email: string }> = {}
    for (const key of ['a', 'b']) {
      const email = `qotan-act-${key}-${stamp}@test.qotan.app`
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password: 'supersecret1',
        email_confirm: true,
      })
      if (error || !data.user) throw new Error(`Failed to create user ${key}: ${error?.message}`)
      created[key] = { id: data.user.id, email }
      await admin.from('profiles').insert({ id: data.user.id, email, full_name: 'Action Integration', status: 'active' })
    }

    userAId = created.a.id
    userBId = created.b.id

    const createBusiness = async (ownerId: string, name: string, slug: string) => {
      const { data, error } = await admin
        .from('businesses')
        .insert({ name, slug, description: 'action integration', owner_id: ownerId, status: 'active' })
        .select('id')
        .single()
      if (error || !data) throw new Error(`Failed to create ${name}: ${error?.message}`)
      return data as { id: string }
    }

    businessA = await createBusiness(userAId, `Action A ${stamp}`, `qotan-act-a-${stamp}`)
    businessB = await createBusiness(userBId, `Action B ${stamp}`, `qotan-act-b-${stamp}`)

    await admin.from('business_members').insert({ business_id: businessA.id, user_id: userAId, role: 'owner' })
    await admin.from('business_members').insert({ business_id: businessB.id, user_id: userBId, role: 'owner' })

    ownerAClient = await signInAs(created.a.email, 'supersecret1')
    ownerBClient = await signInAs(created.b.email, 'supersecret1')

    const { data: productA } = await admin
      .from('products')
      .insert({
        business_id: businessA.id,
        name: `Action Product ${stamp}`,
        sku: `SKU-A-${stamp}`,
        price: 2500,
        currency: 'NGN',
        status: 'active',
        availability: 'available',
      })
      .select('id')
      .single()
    if (!productA) throw new Error('Failed to create product A')
    productAId = productA.id
    productASku = `SKU-A-${stamp}`

    const { data: productB } = await admin
      .from('products')
      .insert({
        business_id: businessB.id,
        name: `Action Product B ${stamp}`,
        sku: `SKU-B-${stamp}`,
        price: 1000,
        currency: 'NGN',
        status: 'active',
        availability: 'available',
      })
      .select('id')
      .single()
    if (!productB) throw new Error('Failed to create product B')
    productBSku = `SKU-B-${stamp}`

    // Confirming an order requires stock (004_business_core.sql), so give the
    // product a healthy buffer before the engine exercises confirmations.
    const { data: restock } = await ownerAClient.rpc('adjust_inventory', {
      p_business_id: businessA.id,
      p_product_id: productAId,
      p_delta: 50,
      p_type: 'RESTOCK',
      p_reason: 'action fixture',
    })
    if (!restock?.ok) throw new Error(`Failed to restock product A: ${restock?.error ?? 'unknown'}`)

    const { error: settingsError } = await ownerAClient.from('ai_agent_settings').upsert(
      { business_id: businessA.id, enabled: true, agent_name: 'Zuma', tone: 'friendly' },
      { onConflict: 'business_id' },
    )
    if (settingsError) throw new Error(`Failed to enable agent: ${settingsError.message}`)

    // The engine's default audit sink reads the server env vars; point them at
    // the live project so runAgentTurn's audit writes don't blow up.
    process.env.SUPABASE_URL ??= TEST_URL!
    process.env.SUPABASE_SERVICE_ROLE_KEY ??= TEST_SERVICE_ROLE!
  }, 180_000)

  afterAll(async () => {
    if (!admin) return
    if (businessA) await admin.from('businesses').delete().eq('id', businessA.id)
    if (businessB) await admin.from('businesses').delete().eq('id', businessB.id)
    if (userAId) await admin.auth.admin.deleteUser(userAId)
    if (userBId) await admin.auth.admin.deleteUser(userBId)
  }, 180_000)

  async function engineContext(customerId: string, conversationId: string, overrides: Partial<ActionContext> = {}): Promise<{ ctx: ActionContext; audits: AuditLogEntry[] }> {
    const audits: AuditLogEntry[] = []
    const ctx: ActionContext = {
      supabase: ownerAClient,
      businessId: businessA.id,
      conversationId,
      customerId,
      userId: userAId,
      audit: async (entry: AuditLogEntry) => {
        audits.push(entry)
      },
      ...overrides,
    }
    return { ctx, audits }
  }

  const createProposal = () => ({ action: 'CREATE_ORDER' as const, parameters: { items: [{ sku: productASku, quantity: 2 }] } })

  it('proposes a CREATE_ORDER and persists only action-engine state', async () => {
    const customerId = await newCustomer()
    const conversationId = await newConversation(customerId)
    const { ctx, audits } = await engineContext(customerId, conversationId)

    const turn = await proposeAction(ctx, createProposal())

    expect(turn.status).toBe('proposed')
    expect(turn.message).toContain('Shall I go ahead?')

    const { data: rows } = await ownerAClient
      .from('action_requests')
      .select('id, action, status, parameters, customer_id')
      .eq('business_id', businessA.id)
      .eq('conversation_id', conversationId)
    expect(rows).toHaveLength(1)
    expect(rows?.[0].status).toBe('proposed')
    expect(rows?.[0].action).toBe('CREATE_ORDER')
    expect(rows?.[0].customer_id).toBe(customerId)
    expect(rows?.[0].parameters).toMatchObject({ items: [{ sku: productASku, quantity: 2 }] })

    const { data: orders } = await admin.from('orders').select('id').eq('customer_id', customerId)
    expect(orders ?? []).toHaveLength(0)

    expect(audits.map((entry) => entry.action)).toEqual(['action.CREATE_ORDER.proposed'])
  }, 180_000)

  it('keeps action_requests isolated between tenants and member-only', async () => {
    const customerId = await newCustomer()
    const conversationId = await newConversation(customerId)
    const { ctx } = await engineContext(customerId, conversationId)
    await proposeAction(ctx, createProposal())

    const { data: foreign } = await ownerBClient.from('action_requests').select('id').eq('business_id', businessA.id)
    expect(foreign ?? []).toHaveLength(0)

    const { error: nonMemberInsert } = await ownerBClient.from('action_requests').insert({
      business_id: businessA.id,
      conversation_id: conversationId,
      action: 'CREATE_ORDER',
      idempotency_key: `sneak-${suffix()}`,
      parameters: { items: [] },
      parameters_hash: 'hash',
    })
    expect(nonMemberInsert).not.toBeNull()
  }, 180_000)

  it('executes a confirmed CREATE_ORDER into a real, confirmed order', async () => {
    const customerId = await newCustomer()
    const conversationId = await newConversation(customerId)
    const { ctx, audits } = await engineContext(customerId, conversationId)

    const proposed = await proposeAction(ctx, createProposal())
    expect(proposed.status).toBe('proposed')

    const { data: pending } = await ownerAClient
      .from('action_requests')
      .select('*')
      .eq('business_id', businessA.id)
      .eq('conversation_id', conversationId)
      .single()
    expect(pending).toBeTruthy()

    const turn = await confirmAction(ctx, pending as unknown as ActionRequestRowLike)

    expect(turn.status).toBe('executed')
    expect(turn.result?.orderNumber).toMatch(/^QTN-\d{8}-\d{5}$/)
    expect(turn.message).toContain(String(turn.result?.orderNumber))

    const { data: order } = await admin
      .from('orders')
      .select('id, status, total')
      .eq('order_number', String(turn.result?.orderNumber))
      .single()
    expect(order).toBeTruthy()
    expect(order?.status).toBe('confirmed')
    expect(order?.total).toBe(5000)

    const { data: row } = await ownerAClient
      .from('action_requests')
      .select('status, result')
      .eq('business_id', businessA.id)
      .eq('conversation_id', conversationId)
      .single()
    expect(row?.status).toBe('executed')
    expect(row?.result).toMatchObject({ status: 'confirmed', total: 5000 })
    expect(row?.result).not.toHaveProperty('id')
    expect(row?.result).not.toHaveProperty('order_id')

    expect(audits.map((entry) => entry.action)).toEqual(['action.CREATE_ORDER.proposed', 'action.CREATE_ORDER.executed'])
    expect(audits[1].recordId).toBe(order?.id)
  }, 180_000)

  it('rejects a cross-tenant SKU at proposal time without creating anything', async () => {
    const customerId = await newCustomer()
    const conversationId = await newConversation(customerId)
    const { ctx, audits } = await engineContext(customerId, conversationId)

    const turn = await proposeAction(ctx, { action: 'CREATE_ORDER', parameters: { items: [{ sku: productBSku, quantity: 1 }] } })

    expect(turn.status).toBe('failed')
    expect(turn.message.toLowerCase()).toContain('could not find')

    const { data: rows } = await ownerAClient.from('action_requests').select('status').eq('business_id', businessA.id).eq('conversation_id', conversationId)
    expect(rows).toHaveLength(1)
    expect(rows?.[0].status).toBe('failed')

    const { data: orders } = await admin.from('orders').select('id').eq('customer_id', customerId)
    expect(orders ?? []).toHaveLength(0)

    expect(audits.some((entry) => entry.action === 'action.CREATE_ORDER.failed')).toBe(true)
  }, 180_000)

  it('declines a proposal without executing it', async () => {
    const customerId = await newCustomer()
    const conversationId = await newConversation(customerId)
    const { ctx, audits } = await engineContext(customerId, conversationId)

    const proposed = await proposeAction(ctx, createProposal())
    expect(proposed.status).toBe('proposed')

    const turn = await handlePendingTurn(ctx, 'no thanks')

    expect(turn?.status).toBe('rejected')
    const { data: rows } = await ownerAClient.from('action_requests').select('status').eq('business_id', businessA.id).eq('conversation_id', conversationId)
    expect(rows).toHaveLength(1)
    expect(rows?.[0].status).toBe('rejected')

    const { data: orders } = await admin.from('orders').select('id').eq('customer_id', customerId)
    expect(orders ?? []).toHaveLength(0)

    expect(audits.some((entry) => entry.action === 'action.CREATE_ORDER.rejected')).toBe(true)
  }, 180_000)

  it('cancels an order end-to-end through runAgentTurn confirmation', async () => {
    const customerId = await newCustomer()
    const conversationId = await newConversation(customerId)
    const order = await rpcCreateOrderFor(customerId, 1, 'deliver in the evening')
    const { data: confirmed } = await ownerAClient.rpc('set_order_status', {
      p_business_id: businessA.id,
      p_order_id: order.order_id,
      p_new_status: 'confirmed',
      p_notes: null,
    })
    expect(confirmed.ok).toBe(true)

    const { ctx } = await engineContext(customerId, conversationId)
    const proposed = await proposeAction(ctx, { action: 'CANCEL_ORDER', parameters: { order_number: order.order_number } })
    expect(proposed.status).toBe('proposed')

    const result = await runAgentTurn(
      {
        supabase: ownerAClient,
        admin,
        userId: userAId,
        deps: {
          provider: new FakeProvider(),
          modelConfig: { model: 'fake-live-actions', temperature: 0.4, maxTokens: 512, timeoutMs: 5_000, retryCount: 0 },
          historyLimit: 20,
          rateLimiter: createConversationRateLimiter({ capacity: 100, refillPerSecond: 100 }),
        },
      },
      { businessId: businessA.id, conversationId, message: 'yes' },
    )

    expect(result.action?.name).toBe('CANCEL_ORDER')
    expect(result.action?.status).toBe('executed')
    expect(result.response.model).toBe('action-engine')

    const { data: assistant } = await ownerAClient
      .from('ai_messages')
      .select('role, metadata')
      .eq('id', result.assistantMessageId)
      .single()
    expect(assistant?.role).toBe('assistant')
    expect(assistant?.metadata.action).toMatchObject({ name: 'CANCEL_ORDER', status: 'executed' })

    const { data: row } = await admin
      .from('orders')
      .select('status')
      .eq('id', order.order_id)
      .single()
    expect(row?.status).toBe('cancelled')

    const { data: actionRow } = await ownerAClient
      .from('action_requests')
      .select('status, result')
      .eq('business_id', businessA.id)
      .eq('conversation_id', conversationId)
      .single()
    expect(actionRow?.status).toBe('executed')
    expect(actionRow?.result?.wasPaid).toBe(false)
  }, 180_000)

  it('auto-executes UPDATE_ORDER notes without asking for confirmation', async () => {
    const customerId = await newCustomer()
    const conversationId = await newConversation(customerId)
    const order = await rpcCreateOrderFor(customerId, 1, 'original')

    const { ctx, audits } = await engineContext(customerId, conversationId)
    const turn = await proposeAction(ctx, { action: 'UPDATE_ORDER', parameters: { order_number: order.order_number, notes: 'please call before arrival' } })

    expect(turn.status).toBe('executed')
    expect(turn.message).toContain(order.order_number)

    const { data: row } = await admin.from('orders').select('notes, status').eq('id', order.order_id).single()
    expect(row?.notes).toBe('please call before arrival')
    expect(row?.status).toBe('pending')

    expect(audits.some((entry) => entry.action === 'action.UPDATE_ORDER.executed')).toBe(true)
  }, 180_000)

  it('never creates a second active proposal for the same identity', async () => {
    const customerId = await newCustomer()
    const conversationId = await newConversation(customerId)
    const { ctx } = await engineContext(customerId, conversationId)

    const first = await proposeAction(ctx, createProposal())
    const second = await proposeAction(ctx, createProposal())

    expect(first.status).toBe('proposed')
    expect(second.status).toBe('proposed')
    expect(second.message).toBe('That request has already been received and is being handled.')

    const { data: active } = await ownerAClient
      .from('action_requests')
      .select('id')
      .eq('business_id', businessA.id)
      .eq('conversation_id', conversationId)
      .eq('status', 'proposed')
    expect(active ?? []).toHaveLength(1)
  }, 180_000)

  it('expires a stale proposal instead of executing it', async () => {
    const customerId = await newCustomer()
    const conversationId = await newConversation(customerId)
    const t0 = new Date()
    const { ctx } = await engineContext(customerId, conversationId, { now: () => t0, confirmationTtlMs: 5_000 })

    const proposed = await proposeAction(ctx, createProposal())
    expect(proposed.status).toBe('proposed')

    const later = new Date(t0.getTime() + 10 * 60 * 1000)
    const { ctx: laterCtx } = await engineContext(customerId, conversationId, { now: () => later, confirmationTtlMs: 5_000 })

    const { data: pendingRow } = await ownerAClient.from('action_requests').select('*').eq('business_id', businessA.id).eq('conversation_id', conversationId).single()
    const turn = await confirmAction(laterCtx, pendingRow as unknown as ActionRequestRowLike)

    expect(turn.status).toBe('expired')

    const { data: row } = await ownerAClient.from('action_requests').select('status').eq('business_id', businessA.id).eq('conversation_id', conversationId).single()
    expect(row?.status).toBe('expired')

    const { data: orders } = await admin.from('orders').select('id').eq('customer_id', customerId)
    expect(orders ?? []).toHaveLength(0)
  }, 180_000)
})
