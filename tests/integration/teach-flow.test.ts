/**
 * Phase 13: Teach QOTAN — Integration tests.
 *
 * Tests the full teach flow using fake Supabase clients:
 *   1. Manager confirms a proposal -> mutation applied
 *   2. Manager rejects a proposal -> no mutation
 *   3. runAgentTurn routes correctly through teach engine
 *   4. Non-manager cannot trigger teach flow
 *   5. Action engine takes priority over teach
 */

import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/audit', () => ({
  writeAuditLog: vi.fn(async () => {}),
}))

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() },
}))

import { createConversationRateLimiter } from '@/lib/ai/rate-limit'
import { runAgentTurn, type AgentServiceDeps } from '@/lib/ai/service'
import type { AiProvider, AiProviderResult } from '@/lib/ai/types'
import { runDeterministicEngine } from '@/lib/deterministic/responder'
import { createFakeSupabase, type FakeDatabase } from '@/tests/helpers/fake-supabase-actions'
import { confirmKnowledgeProposal, createKnowledgeProposal, rejectKnowledgeProposal } from '@/lib/teach'
import { listProducts } from '@/lib/ai/tools/implementations/products'
import type { TeachContext } from '@/lib/teach'

// =============================================================================
// Test Helpers
// =============================================================================

function seedDb(): FakeDatabase {
  return {
    businesses: [{ id: 'b-1', name: 'Zuma Collections' }],
    business_profiles: [],
    business_hours: [],
    business_delivery: [],
    business_payment_info: [],
    products: [{ id: 'p-1', business_id: 'b-1', name: 'Spicy Suya', price: 2500, currency: 'NGN', status: 'active', sku: 'SUYA-01', availability: 'available' }],
    inventory: [],
    categories: [],
    customers: [],
    orders: [],
    business_faqs: [{ id: 'faq-1', business_id: 'b-1', question: 'Do you deliver?', answer: 'Yes, within Lagos.', is_active: true }],
    business_policies: [],
    knowledge_documents: [],
    action_requests: [],
    ai_conversations: [],
    ai_messages: [],
    knowledge_proposals: [],
    business_members: [{ id: 'mem-1', business_id: 'b-1', user_id: 'user-1', role: 'owner', status: 'active' }],
  } as unknown as FakeDatabase
}

function deps(provider: AiProvider): AgentServiceDeps {
  return {
    provider,
    modelConfig: { model: 'gpt-4o-mini', temperature: 0.4, maxTokens: 512, timeoutMs: 30_000, retryCount: 1 },
    historyLimit: 20,
    rateLimiter: createConversationRateLimiter({ capacity: 100, refillPerSecond: 100 }),
  }
}

class FakeProvider implements AiProvider {
  readonly name = 'fake'
  calls = 0
  constructor(private readonly respond: () => AiProviderResult) {}
  async generateResponse(): Promise<AiProviderResult> {
    this.calls++
    return this.respond()
  }
}

function createMemberAndAdmin(db: FakeDatabase) {
  return {
    memberClient: createFakeSupabase(db),
    adminClient: createFakeSupabase(db),
  }
}

function teachCtx(supabase: any, admin: any): TeachContext {
  return { supabase, admin, businessId: 'b-1', userId: 'user-1', conversationId: 'conv-1' }
}

function seedPendingProposal(db: FakeDatabase, overrides: Record<string, unknown> = {}) {
  db.knowledge_proposals = [{
    id: 'prop-1',
    business_id: 'b-1',
    user_id: 'user-1',
    conversation_id: 'conv-1',
    knowledge_area: 'faqs',
    operation: 'create',
    target_id: null,
    target_name: 'Test FAQ',
    proposed_data: { question: 'What are your hours?', answer: 'We are open 9-5.' },
    current_data: null,
    explanation: 'Adding a new FAQ about hours',
    status: 'pending',
    confirmed_at: null,
    confirmed_by: null,
    applied_at: null,
    applied_by: null,
    error: null,
    expires_at: new Date(Date.now() + 3600000).toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  } as any]
}

function seedConversation(db: FakeDatabase) {
  db.ai_conversations = [{
    id: 'conv-1',
    business_id: 'b-1',
    status: 'open',
    customer_id: null,
  }]
}

// =============================================================================
// Teach Flow: Direct Service Tests (Confirm / Reject only)
// =============================================================================

describe('teach flow — direct service confirm/reject', () => {
  it('creates then updates a database product with one confirmation per change', async () => {
    const db = seedDb()
    db.products = []
    const { memberClient, adminClient } = createMemberAndAdmin(db)
    const ctx = teachCtx(memberClient, adminClient)

    const created = await createKnowledgeProposal(ctx, 'We now sell chocolate cake for ₦2,000')
    expect(created.ok).toBe(true)
    if (!created.ok) return
    const createConfirmation = await confirmKnowledgeProposal(ctx, created.proposal.id)
    expect(createConfirmation.ok).toBe(true)
    expect(db.products).toHaveLength(1)
    expect(db.products[0]).toMatchObject({ name: 'chocolate cake', price: 2000, status: 'active' })

    const updated = await createKnowledgeProposal(ctx, 'Change chocolate cake to ₦2,500')
    expect(updated.ok).toBe(true)
    if (!updated.ok) return
    expect(updated.proposal.knowledge_area).toBe('prices')
    expect(updated.proposal.target_id).toBe(db.products[0].id)
    const updateConfirmation = await confirmKnowledgeProposal(ctx, updated.proposal.id)
    expect(updateConfirmation.ok).toBe(true)
    expect(db.products[0].price).toBe(2500)

    const priceReply = await runDeterministicEngine(memberClient, 'b-1', 'conv-1', null, 'How much is chocolate cake?')
    expect(priceReply.handled).toBe(true)
    expect(priceReply.response).toContain('₦2,500')

    const replay = await confirmKnowledgeProposal(ctx, updated.proposal.id)
    expect(replay.ok).toBe(false)
    expect(db.products[0].price).toBe(2500)
    expect(db.products).toHaveLength(1)
  })

  it('resolves "its price" against a uniquely discussed current product', async () => {
    const db = seedDb()
    db.products = []
    const { memberClient, adminClient } = createMemberAndAdmin(db)
    const created = await createKnowledgeProposal(teachCtx(memberClient, adminClient), 'We now sell vanilla cake for ₦2,000')
    expect(created.ok).toBe(true)
    if (!created.ok) return
    const createConfirmation = await confirmKnowledgeProposal(teachCtx(memberClient, adminClient), created.proposal.id)
    expect(createConfirmation.ok).toBe(true)
    expect(db.products).toHaveLength(1)

    const ctx: TeachContext = {
      ...teachCtx(memberClient, adminClient),
      conversationContext: [{ role: 'assistant', content: 'Vanilla cake costs ₦2,000.' }],
    }

    const proposal = await createKnowledgeProposal(ctx, 'Change its price to ₦2,500')
    expect(proposal.ok).toBe(true)
    if (!proposal.ok) return
    expect(proposal.proposal.target_id).toBe(db.products[0].id)
    const confirmed = await confirmKnowledgeProposal(ctx, proposal.proposal.id)
    expect(confirmed.ok).toBe(true)
    expect(db.products[0].price).toBe(2500)
  })

  it('asks for clarification when a generic cake reference matches multiple catalog products', async () => {
    const db = seedDb()
    db.products = [
      { id: 'cake-1', business_id: 'b-1', name: 'Chocolate Cake', price: 2000, currency: 'NGN', status: 'active' },
      { id: 'cake-2', business_id: 'b-1', name: 'Vanilla Cake', price: 2200, currency: 'NGN', status: 'active' },
    ]
    const { memberClient, adminClient } = createMemberAndAdmin(db)
    const result = await createKnowledgeProposal(teachCtx(memberClient, adminClient), 'Change the cake price to ₦2,500')
    expect(result).toMatchObject({ ok: false, code: 'AMBIGUOUS_TARGET' })
    if (!result.ok) expect(result.error).toContain('Chocolate Cake, Vanilla Cake')
    expect(db.knowledge_proposals).toHaveLength(0)
  })

  it('retargets the existing proposal on clarification, then applies it once on approval', async () => {
    const db = seedDb()
    db.products = [{ id: 'cake-1', business_id: 'b-1', name: 'Chocolate Cake', price: 2000, currency: 'NGN', status: 'active' }]
    seedPendingProposal(db, {
      knowledge_area: 'prices',
      operation: 'update',
      target_id: null,
      target_name: 'cake',
      proposed_data: { price: 2500, currency: 'NGN' },
    })
    seedConversation(db)
    const { memberClient, adminClient } = createMemberAndAdmin(db)
    const provider = new FakeProvider(() => ({ text: 'must not be called', model: 'fake', latencyMs: 1 }))

    const clarification = await runAgentTurn(
      { supabase: memberClient, admin: adminClient, userId: 'user-1', deps: deps(provider) },
      { businessId: 'b-1', conversationId: 'conv-1', message: 'I mean Chocolate Cake' },
    )
    expect(clarification.queryType).toBe('teach.clarify')
    expect(db.knowledge_proposals).toHaveLength(1)
    expect(db.knowledge_proposals[0]).toMatchObject({ id: 'prop-1', target_id: 'cake-1', target_name: 'Chocolate Cake' })

    const confirmation = await runAgentTurn(
      { supabase: memberClient, admin: adminClient, userId: 'user-1', deps: deps(provider) },
      { businessId: 'b-1', conversationId: 'conv-1', message: 'yes' },
    )
    expect(confirmation.queryType).toBe('teach.confirm')
    expect(db.products[0].price).toBe(2500)
    expect(db.knowledge_proposals).toHaveLength(1)
    expect(provider.calls).toBe(0)
  })

  it('archives deleted products so the product listing tool excludes them', async () => {
    const db = seedDb()
    const { memberClient, adminClient } = createMemberAndAdmin(db)
    const ctx = teachCtx(memberClient, adminClient)
    const proposal = await createKnowledgeProposal(ctx, 'We no longer sell Spicy Suya')
    expect(proposal.ok).toBe(true)
    if (!proposal.ok) return

    const confirmed = await confirmKnowledgeProposal(ctx, proposal.proposal.id)
    expect(confirmed.ok).toBe(true)
    expect(db.products[0].status).toBe('archived')
    const listing = await listProducts.execute({
      supabase: memberClient,
      admin: adminClient,
      businessId: 'b-1',
      conversationId: 'conv-1',
      customerId: null,
      userId: 'user-1',
      isManager: true,
    }, {})
    expect(listing.data).toMatchObject({ products: [], count: 0 })
  })

  it('confirms a pending proposal and applies FAQ mutation', async () => {
    const db = seedDb()
    const { memberClient, adminClient } = createMemberAndAdmin(db)
    seedPendingProposal(db)

    const ctx = teachCtx(memberClient, adminClient)
    const result = await confirmKnowledgeProposal(ctx, 'prop-1')

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.proposal.status).toBe('applied')
    }

    const insertedFaq = db.business_faqs.find(f => f.question === 'What are your hours?')
    expect(insertedFaq).toBeTruthy()
    expect(insertedFaq?.answer).toBe('We are open 9-5.')
  })

  it('rejects a pending proposal without mutation', async () => {
    const db = seedDb()
    const { memberClient, adminClient } = createMemberAndAdmin(db)
    seedPendingProposal(db)

    const ctx = teachCtx(memberClient, adminClient)
    const result = await rejectKnowledgeProposal(ctx, 'prop-1')

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.proposal.status).toBe('rejected')
    }

    const faq = db.business_faqs.find(f => f.question === 'What are your hours?')
    expect(faq).toBeUndefined()
  })

  it('cannot confirm a non-existent proposal', async () => {
    const db = seedDb()
    const { memberClient, adminClient } = createMemberAndAdmin(db)
    const ctx = teachCtx(memberClient, adminClient)

    const result = await confirmKnowledgeProposal(ctx, 'non-existent-id')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('PROPOSAL_NOT_FOUND')
    }
  })

  it('cannot reject a non-existent proposal', async () => {
    const db = seedDb()
    const { memberClient, adminClient } = createMemberAndAdmin(db)
    const ctx = teachCtx(memberClient, adminClient)

    const result = await rejectKnowledgeProposal(ctx, 'non-existent-id')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('PROPOSAL_NOT_FOUND')
    }
  })

  it('cannot confirm an already-applied proposal', async () => {
    const db = seedDb()
    const { memberClient, adminClient } = createMemberAndAdmin(db)
    seedPendingProposal(db, { status: 'applied' })

    const ctx = teachCtx(memberClient, adminClient)
    const result = await confirmKnowledgeProposal(ctx, 'prop-1')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('PROPOSAL_NOT_PENDING')
    }
  })
})

// =============================================================================
// Teach Flow: Through runAgentTurn (with mocked createKnowledgeProposal)
// =============================================================================

describe('teach flow — through runAgentTurn', () => {
  it('confirms pending proposal when manager says yes', async () => {
    const db = seedDb()
    seedPendingProposal(db)
    seedConversation(db)

    const { memberClient, adminClient } = createMemberAndAdmin(db)
    const noOpProvider = new FakeProvider(() => ({ text: 'should not be called', model: 'gpt-4o-mini', latencyMs: 100 }))

    const result = await runAgentTurn(
      { supabase: memberClient, admin: adminClient, userId: 'user-1', deps: deps(noOpProvider) },
      { businessId: 'b-1', conversationId: 'conv-1', message: 'yes' },
    )

    expect(result.response.model).toBe('teach-engine')
    expect(result.queryType).toBe('teach.confirm')
    expect(result.response.text).toContain('applied')
  })

  it('rejects pending proposal when manager says no', async () => {
    const db = seedDb()
    seedPendingProposal(db)
    seedConversation(db)

    const { memberClient, adminClient } = createMemberAndAdmin(db)
    const noOpProvider = new FakeProvider(() => ({ text: 'should not be called', model: 'gpt-4o-mini', latencyMs: 100 }))

    const result = await runAgentTurn(
      { supabase: memberClient, admin: adminClient, userId: 'user-1', deps: deps(noOpProvider) },
      { businessId: 'b-1', conversationId: 'conv-1', message: 'no' },
    )

    expect(result.response.model).toBe('teach-engine')
    expect(result.queryType).toBe('teach.reject')
    expect(result.response.text).toContain('Rejected')
  })

  it('falls through to normal flow when manager sends a question (no pending proposal, no teach pattern)', async () => {
    const db = seedDb()
    seedConversation(db)

    const { memberClient, adminClient } = createMemberAndAdmin(db)
    const normalProvider = new FakeProvider(() => ({
      text: 'Hello! How can I help you today?',
      model: 'gpt-4o-mini',
      latencyMs: 100,
    }))

    const result = await runAgentTurn(
      { supabase: memberClient, admin: adminClient, userId: 'user-1', deps: deps(normalProvider) },
      { businessId: 'b-1', conversationId: 'conv-1', message: 'Hello, what do you sell?' },
    )

    expect(result.response.model).not.toBe('teach-engine')
    expect(result.queryType).not.toContain('teach')
  })

  it('non-manager user never enters teach flow', async () => {
    const db = seedDb()
    db.business_members = [
      { id: 'mem-2', business_id: 'b-1', user_id: 'user-2', role: 'staff', status: 'active' },
    ]
    seedConversation(db)

    const { memberClient, adminClient } = createMemberAndAdmin(db)
    const normalProvider = new FakeProvider(() => ({
      text: 'I cannot help with that.',
      model: 'gpt-4o-mini',
      latencyMs: 100,
    }))

    const result = await runAgentTurn(
      { supabase: memberClient, admin: adminClient, userId: 'user-2', deps: deps(normalProvider) },
      { businessId: 'b-1', conversationId: 'conv-1', message: 'we now close at 10pm instead of 8pm' },
    )

    expect(result.response.model).not.toBe('teach-engine')
  })
})

// =============================================================================
// Action Engine Priority
// =============================================================================

describe('action engine takes priority over teach', () => {
  it('pending action turn is handled before teach detection', async () => {
    const db = seedDb()
    seedConversation(db)

    db.action_requests = [{
      id: 'ar-1',
      business_id: 'b-1',
      conversation_id: 'conv-1',
      customer_id: null,
      status: 'proposed',
      name: 'CREATE_ORDER',
      parameters: { items: [{ sku: 'SUYA-01', quantity: 2 }] },
      result: null,
      error: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }]

    const { memberClient, adminClient } = createMemberAndAdmin(db)

    const result = await runAgentTurn(
      { supabase: memberClient, admin: adminClient, userId: 'user-1', deps: deps(new FakeProvider(() => ({ text: 'should not be called', model: 'gpt-4o-mini', latencyMs: 100 }))) },
      { businessId: 'b-1', conversationId: 'conv-1', message: 'yes' },
    )

    expect(result.response.model).toBe('action-engine')
    expect(result.response.model).not.toBe('teach-engine')
  })
})
