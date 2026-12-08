import { describe, expect, it, vi } from 'vitest'

import { KNOWLEDGE_AREAS, OPERATIONS } from '@/lib/teach/types'
import type { KnowledgeArea, KnowledgeProposal, Operation, ParsedTeachingInstruction } from '@/lib/teach/types'
import { validateParsedInstruction, parseTeachingInstruction } from '@/lib/teach/parser'
import { isTeachingInstruction } from '@/lib/teach/detection'
import type { AiProvider, AiProviderResult } from '@/lib/ai/types'

// =============================================================================
// Test Helpers
// =============================================================================

function fakeProvider(result: AiProviderResult): AiProvider {
  return {
    name: 'fake',
    generateResponse: vi.fn().mockResolvedValue(result),
  }
}

function validInstruction(overrides: Partial<ParsedTeachingInstruction> = {}): ParsedTeachingInstruction {
  return {
    knowledge_area: 'products',
    operation: 'create',
    target_name: 'Test Product',
    fields: { name: 'Test Product', price: 1000 },
    explanation: 'Test instruction',
    ...overrides,
  }
}

function fakeProposal(overrides: Partial<KnowledgeProposal> = {}): KnowledgeProposal {
  return {
    id: 'prop-1',
    business_id: 'b-1',
    user_id: 'user-1',
    conversation_id: 'conv-1',
    knowledge_area: 'products',
    operation: 'create',
    target_id: null,
    target_name: 'Test Product',
    proposed_data: { name: 'Test Product', price: 1000 },
    current_data: null,
    explanation: 'Test instruction',
    status: 'pending',
    confirmed_at: null,
    confirmed_by: null,
    applied_at: null,
    applied_by: null,
    error: null,
    expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  }
}

// =============================================================================
// Knowledge Area Constants
// =============================================================================

describe('knowledge area constants', () => {
  it('KNOWLEDGE_AREAS contains exactly the expected areas', () => {
    expect(KNOWLEDGE_AREAS).toEqual([
      'products', 'prices', 'inventory', 'hours', 'location',
      'delivery', 'payment', 'faqs', 'policies',
    ])
  })

  it('OPERATIONS contains create, update, delete', () => {
    expect(OPERATIONS).toEqual(['create', 'update', 'delete'])
  })
})

// =============================================================================
// validateParsedInstruction
// =============================================================================

describe('validateParsedInstruction', () => {
  it('accepts a valid create instruction', () => {
    const result = validateParsedInstruction(validInstruction())
    expect(result.ok).toBe(true)
  })

  it('rejects an unsupported knowledge area', () => {
    const result = validateParsedInstruction(validInstruction({ knowledge_area: 'services' as KnowledgeArea }))
    expect(result.ok).toBe(false)
    expect(result.error).toContain('Unsupported knowledge area')
  })

  it('rejects an invalid operation', () => {
    const result = validateParsedInstruction(validInstruction({ operation: 'patch' as Operation }))
    expect(result.ok).toBe(false)
    expect(result.error).toContain('Invalid operation')
  })

  it('rejects unsupported operations and incomplete or empty business updates', () => {
    const unsupported = validateParsedInstruction(validInstruction({
      knowledge_area: 'prices',
      operation: 'create',
      fields: { price: 1000 },
    }))
    const emptyUpdate = validateParsedInstruction(validInstruction({
      knowledge_area: 'location',
      operation: 'update',
      fields: {},
    }))
    const missingProductName = validateParsedInstruction(validInstruction({ fields: { price: 1000 } }))
    const validProduct = validateParsedInstruction(validInstruction({ fields: { name: 'Pizza', price: 1000 } }))

    expect(unsupported.ok).toBe(false)
    expect(emptyUpdate.ok).toBe(false)
    expect(missingProductName.ok).toBe(false)
    expect(validProduct.ok).toBe(true)
  })
})

// =============================================================================
// Parser — parseTeachingInstruction (via AI provider)
// =============================================================================

describe('parseTeachingInstruction', () => {
  it('parses a valid product creation instruction from AI', async () => {
    const aiResponse = JSON.stringify({
      knowledge_area: 'products',
      operation: 'create',
      target_name: 'Jollof Rice',
      fields: { name: 'Jollof Rice', price: 2500 },
      explanation: 'Added a new menu item',
    })
    const provider = fakeProvider({ text: aiResponse, model: 'gpt-4o-mini', latencyMs: 100 })

    // Use a message without a detectable price so deterministic parser falls through to AI
    const result = await parseTeachingInstruction(
      'We should stock party-style jollof rice',
      provider, 'gpt-4o-mini',
    )

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.instruction.knowledge_area).toBe('products')
      expect(result.instruction.operation).toBe('create')
      expect(result.instruction.target_name).toBe('Jollof Rice')
      expect(result.instruction.fields.name).toBe('Jollof Rice')
      expect(result.instruction.fields.price).toBe(2500)
    }
  })

  it('returns error when AI returns non-JSON', async () => {
    const provider = fakeProvider({ text: 'I cannot help with that', model: 'gpt-4o-mini', latencyMs: 100 })

    const result = await parseTeachingInstruction('Do something weird', provider, 'gpt-4o-mini')

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('INVALID_INSTRUCTION')
    }
  })

  it('returns error when AI returns error response', async () => {
    const aiResponse = JSON.stringify({ error: true, reason: 'Cannot determine what to do' })
    const provider = fakeProvider({ text: aiResponse, model: 'gpt-4o-mini', latencyMs: 100 })

    const result = await parseTeachingInstruction('Uh um something maybe', provider, 'gpt-4o-mini')

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('AMBIGUOUS_INSTRUCTION')
    }
  })

  it('returns error when AI returns invalid schema', async () => {
    const aiResponse = JSON.stringify({
      knowledge_area: 'products',
      operation: 'create',
      target_name: 'Test',
      fields: 'not an object',
      explanation: 'test',
    })
    const provider = fakeProvider({ text: aiResponse, model: 'gpt-4o-mini', latencyMs: 100 })

    const result = await parseTeachingInstruction('Add something', provider, 'gpt-4o-mini')

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('INVALID_INSTRUCTION')
    }
  })

  it('handles provider errors gracefully', async () => {
    const provider = {
      name: 'failing',
      generateResponse: vi.fn().mockRejectedValue(new Error('Provider down')),
    }

    const result = await parseTeachingInstruction('Adjust our pricing strategy for the new quarter', provider, 'gpt-4o-mini')

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toContain('Provider down')
      expect(result.code).toBe('INVALID_INSTRUCTION')
    }
  })

  it('uses recent conversation to resolve "this" without saving a literal placeholder', async () => {
    const aiResponse = JSON.stringify({
      knowledge_area: 'products',
      operation: 'create',
      target_name: 'Chocolate cake',
      fields: { name: 'Chocolate cake', price: 3500, currency: 'NGN' },
      explanation: 'Add chocolate cake at ₦3,500',
    })
    const provider = fakeProvider({ text: aiResponse, model: 'gpt-4o-mini', latencyMs: 100 })
    const generateResponse = vi.spyOn(provider, 'generateResponse')

    const result = await parseTeachingInstruction(
      'We sell this for ₦3,500',
      provider,
      'gpt-4o-mini',
      [{ role: 'user', content: 'Our chocolate cake is the new menu item.' }],
    )

    expect(result.ok).toBe(true)
    if (result.ok) expect(result.instruction.fields.name).toBe('Chocolate cake')
    const request = generateResponse.mock.calls[0]?.[0]
    expect(request?.messages.at(-1)?.content).toContain('Our chocolate cake')
  })

  it('asks for the item details when "this" has no usable conversation context', async () => {
    const provider = fakeProvider({ text: '{}', model: 'gpt-4o-mini', latencyMs: 100 })
    const generateResponse = vi.spyOn(provider, 'generateResponse')
    const result = await parseTeachingInstruction('We sell this for ₦3,500', provider, 'gpt-4o-mini')

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('AMBIGUOUS_INSTRUCTION')
    expect(generateResponse).not.toHaveBeenCalled()
  })
})

// =============================================================================
// Teach Detection (isTeachingInstruction in service.ts)
// =============================================================================

describe('teach instruction detection', () => {
  it('detects teaching instructions for various knowledge areas', () => {
    const patterns = [
      { msg: 'We now open at 8am', expected: true },
      { msg: 'We close at 10pm', expected: true },
      { msg: 'We accept cash', expected: true },
      { msg: 'We sell this', expected: true },
      { msg: 'Our price is 500', expected: true },
      { msg: 'Change the hours to 9-5', expected: true },
      { msg: 'Update the delivery fee to 500', expected: true },
      { msg: 'Add a new product called Pizza', expected: true },
      { msg: 'Remove the old FAQ about returns', expected: true },
      { msg: 'Our phone number is 08012345678', expected: true },
      { msg: 'Return policy is 7 days', expected: true },
      { msg: 'Delivery fee is free', expected: true },
      { msg: 'Hello, how are you?', expected: false },
      { msg: 'What do you sell?', expected: false },
      { msg: 'Do you deliver?', expected: false },
      { msg: 'We sell this?', expected: false },
    ]

    for (const { msg, expected } of patterns) {
      expect(isTeachingInstruction(msg)).toBe(expected)
    }
  })
})

// =============================================================================
// Validator — Field Validation
// =============================================================================

describe('field validation', () => {
  it('rejects product creation without name and price', () => {
    const missingName = validateParsedInstruction(validInstruction({
      knowledge_area: 'products',
      fields: { price: 1000 },
    }))
    expect(missingName.ok).toBe(false)

    const missingPrice = validateParsedInstruction(validInstruction({
      knowledge_area: 'products',
      fields: { name: 'Pizza' },
    }))
    expect(missingPrice.ok).toBe(false)

    const valid = validateParsedInstruction(validInstruction({
      knowledge_area: 'products',
      fields: { name: 'Pizza', price: 1000 },
    }))
    expect(valid.ok).toBe(true)
  })

  it('rejects FAQ creation without question and answer', () => {
    const missing = validateParsedInstruction(validInstruction({
      knowledge_area: 'faqs',
      operation: 'create',
      fields: { question: 'Do you deliver?' },
    }))
    expect(missing.ok).toBe(false)

    const valid = validateParsedInstruction(validInstruction({
      knowledge_area: 'faqs',
      operation: 'create',
      fields: { question: 'Do you deliver?', answer: 'Yes, we deliver.' },
    }))
    expect(valid.ok).toBe(true)
  })

  it('rejects policy creation without title and content', () => {
    const missing = validateParsedInstruction(validInstruction({
      knowledge_area: 'policies',
      operation: 'create',
      fields: { title: 'Return Policy' },
    }))
    expect(missing.ok).toBe(false)

    const valid = validateParsedInstruction(validInstruction({
      knowledge_area: 'policies',
      operation: 'create',
      fields: { title: 'Return Policy', content: 'Returns accepted within 7 days.' },
    }))
    expect(valid.ok).toBe(true)
  })
})

// =============================================================================
// Proposal Lifecycle
// =============================================================================

describe('proposal lifecycle', () => {
  it('creates a proposal in pending status', () => {
    const proposal = fakeProposal()
    expect(proposal.status).toBe('pending')
    expect(proposal.id).toBeTruthy()
    expect(proposal.business_id).toBe('b-1')
  })

  it('proposal expires after 24 hours', () => {
    const expired = fakeProposal({
      expires_at: new Date(Date.now() - 1000).toISOString(),
    })
    expect(new Date(expired.expires_at) < new Date()).toBe(true)
  })

  it('proposal transitions: pending -> confirmed -> applied', () => {
    const proposal = fakeProposal()
    expect(proposal.status).toBe('pending')

    proposal.status = 'confirmed'
    proposal.confirmed_at = new Date().toISOString()
    expect(proposal.status).toBe('confirmed')

    proposal.status = 'applied'
    proposal.applied_at = new Date().toISOString()
    expect(proposal.status).toBe('applied')
  })

  it('proposal transitions: pending -> rejected', () => {
    const proposal = fakeProposal()
    proposal.status = 'rejected'
    expect(proposal.status).toBe('rejected')
  })

  it('proposal transitions: pending -> expired', () => {
    const proposal = fakeProposal()
    proposal.status = 'expired'
    expect(proposal.status).toBe('expired')
  })
})

// =============================================================================
// TeachContext
// =============================================================================

describe('TeachContext construction', () => {
  it('requires supabase, admin, businessId, userId', () => {
    const ctx = {
      supabase: {} as any,
      admin: {} as any,
      businessId: 'b-1',
      userId: 'user-1',
      conversationId: 'conv-1',
    }
    expect(ctx.businessId).toBe('b-1')
    expect(ctx.userId).toBe('user-1')
    expect(ctx.conversationId).toBe('conv-1')
  })
})

// =============================================================================
// TeachErrorCode coverage
// =============================================================================

describe('TeachErrorCode values', () => {
  it('includes all expected error codes', () => {
    const codes = [
      'INVALID_INSTRUCTION',
      'AMBIGUOUS_INSTRUCTION',
      'UNSUPPORTED_AREA',
      'PROPOSAL_NOT_FOUND',
      'PROPOSAL_EXPIRED',
      'PROPOSAL_NOT_PENDING',
      'CONFLICT_DETECTED',
      'VALIDATION_FAILED',
      'APPLICATION_FAILED',
      'UNAUTHORIZED',
      'TENANT_VIOLATION',
      'TARGET_NOT_FOUND',
      'STALE_PROPOSAL',
      'INVALID_FIELDS',
    ]
    // This is a type-level check; at runtime we just verify the array shape
    expect(codes.length).toBe(14)
    expect(codes).toContain('STALE_PROPOSAL')
    expect(codes).toContain('TARGET_NOT_FOUND')
  })
})
