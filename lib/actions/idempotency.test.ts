import { describe, expect, it } from 'vitest'

import { buildIdempotencyKey, canonicalJson, hashParameters } from '@/lib/actions/idempotency'

describe('canonicalJson', () => {
  it('is stable across object key order', () => {
    expect(canonicalJson({ a: 1, b: 2, c: { d: [1, 2], e: 'x' } })).toBe(canonicalJson({ c: { e: 'x', d: [1, 2] }, b: 2, a: 1 }))
  })

  it('keeps array order significant', () => {
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]))
  })
})

describe('buildIdempotencyKey', () => {
  it('is deterministic for identical inputs', () => {
    const input = { businessId: 'b-1', conversationId: 'c-1', action: 'CREATE_ORDER', parameters: { items: [{ sku: 'A', quantity: 1 }] } }
    expect(buildIdempotencyKey(input)).toBe(buildIdempotencyKey({ ...input }))
  })

  it('differs across businesses, conversations, actions, and parameters', () => {
    const base = { businessId: 'b-1', conversationId: 'c-1', action: 'CREATE_ORDER', parameters: { items: [{ sku: 'A', quantity: 1 }] } }
    expect(buildIdempotencyKey(base)).not.toBe(buildIdempotencyKey({ ...base, businessId: 'b-2' }))
    expect(buildIdempotencyKey(base)).not.toBe(buildIdempotencyKey({ ...base, conversationId: 'c-2' }))
    expect(buildIdempotencyKey(base)).not.toBe(buildIdempotencyKey({ ...base, action: 'CANCEL_ORDER' }))
    expect(buildIdempotencyKey(base)).not.toBe(buildIdempotencyKey({ ...base, parameters: { items: [{ sku: 'A', quantity: 2 }] } }))
  })

  it('ignores object key ordering within parameters', () => {
    const a = buildIdempotencyKey({
      businessId: 'b-1',
      conversationId: 'c-1',
      action: 'CREATE_ORDER',
      parameters: { items: [{ sku: 'A', quantity: 1 }], notes: 'x' },
    })
    const b = buildIdempotencyKey({
      businessId: 'b-1',
      conversationId: 'c-1',
      action: 'CREATE_ORDER',
      parameters: { notes: 'x', items: [{ quantity: 1, sku: 'A' }] },
    })
    expect(a).toBe(b)
  })
})

describe('hashParameters', () => {
  it('is deterministic', () => {
    expect(hashParameters({ a: [1, 2], b: 'x' })).toBe(hashParameters({ b: 'x', a: [1, 2] }))
  })
})
