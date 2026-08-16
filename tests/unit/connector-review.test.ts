import { describe, expect, it } from 'vitest'

import { classifyRecord, isNormalizedRecord } from '@/lib/connectors/review'
import type { NormalizedRecord } from '@/lib/connectors/types'

function product(overrides: Partial<Extract<NormalizedRecord, { entityType: 'product' }>> = {}): NormalizedRecord {
  return {
    entityType: 'product',
    externalRef: 'p-1',
    name: 'Jollof Rice',
    sku: 'JLR-001',
    price: 3500,
    ...overrides,
  }
}

function customer(overrides: Partial<Extract<NormalizedRecord, { entityType: 'customer' }>> = {}): NormalizedRecord {
  return {
    entityType: 'customer',
    externalRef: 'c-1',
    name: 'Ada',
    phone: '+2348000000000',
    ...overrides,
  }
}

function inventory(overrides: Partial<Extract<NormalizedRecord, { entityType: 'inventory' }>> = {}): NormalizedRecord {
  return {
    entityType: 'inventory',
    externalRef: 'i-1',
    productExternalRef: 'p-1',
    quantity: 10,
    ...overrides,
  }
}

function order(overrides: Partial<Extract<NormalizedRecord, { entityType: 'order' }>> = {}): NormalizedRecord {
  return {
    entityType: 'order',
    externalRef: 'o-1',
    customerExternalRef: 'c-1',
    items: [{ productExternalRef: 'p-1', quantity: 2 }],
    ...overrides,
  }
}

describe('isNormalizedRecord structural guard', () => {
  it('accepts well-formed records', () => {
    expect(isNormalizedRecord(product())).toBe(true)
    expect(isNormalizedRecord(customer())).toBe(true)
    expect(isNormalizedRecord(inventory())).toBe(true)
    expect(isNormalizedRecord(order())).toBe(true)
  })

  it('rejects non-objects and unknown entities', () => {
    expect(isNormalizedRecord(null)).toBe(false)
    expect(isNormalizedRecord('product')).toBe(false)
    expect(isNormalizedRecord({ entityType: 'widget' })).toBe(false)
  })

  it('rejects records missing required structural fields', () => {
    expect(isNormalizedRecord({ entityType: 'product', name: 'X' })).toBe(false)
    expect(isNormalizedRecord({ entityType: 'inventory', externalRef: 'i', quantity: 1 })).toBe(false)
    expect(isNormalizedRecord({ entityType: 'order', externalRef: 'o', items: 'not-array' })).toBe(false)
  })
})

describe('classifyRecord — product', () => {
  it('accepts a clean product', () => {
    const result = classifyRecord(product())
    expect(result.status).toBe('accepted')
  })

  it('rejects a product with no external ref or name', () => {
    const missingRef = classifyRecord(product({ externalRef: '' }))
    expect(missingRef.status).toBe('rejected')
    expect((missingRef as { validationErrors: { field: string }[] }).validationErrors.map((e) => e.field)).toContain('externalRef')

    const missingName = classifyRecord(product({ name: '  ' }))
    expect(missingName.status).toBe('rejected')
    expect((missingName as { validationErrors: { field: string }[] }).validationErrors.map((e) => e.field)).toContain('name')
  })

  it('rejects a negative or non-numeric price', () => {
    expect(classifyRecord(product({ price: -1 })).status).toBe('rejected')
    expect(classifyRecord(product({ price: NaN })).status).toBe('rejected')
  })

  it('flags a zero price and a missing SKU for review', () => {
    const zeroPrice = classifyRecord(product({ price: 0 }))
    expect(zeroPrice.status).toBe('review')
    expect((zeroPrice as { validationErrors: { field: string }[] }).validationErrors.map((e) => e.field)).toContain('price')

    const noSku = classifyRecord(product({ sku: null }))
    expect(noSku.status).toBe('review')
    expect((noSku as { validationErrors: { field: string }[] }).validationErrors.map((e) => e.field)).toContain('sku')
  })

  it('rejects an oversized image list and flags non-http image URLs for review', () => {
    const tooMany = classifyRecord(product({ images: Array.from({ length: 13 }, (_, i) => `https://img.test/${i}.png`) }))
    expect(tooMany.status).toBe('rejected')

    const badUrl = classifyRecord(product({ images: ['ftp://img.test/x.png'] }))
    expect(badUrl.status).toBe('review')
  })
})

describe('classifyRecord — customer', () => {
  it('accepts a customer with a phone', () => {
    expect(classifyRecord(customer()).status).toBe('accepted')
  })

  it('rejects a customer with no contact channel', () => {
    const result = classifyRecord(customer({ phone: null, email: null }))
    expect(result.status).toBe('rejected')
    expect((result as { validationErrors: { field: string }[] }).validationErrors.map((e) => e.field)).toContain('identity')
  })

  it('rejects a malformed email', () => {
    expect(classifyRecord(customer({ phone: null, email: 'not-an-email' })).status).toBe('rejected')
  })
})

describe('classifyRecord — inventory', () => {
  it('accepts a whole, non-negative quantity', () => {
    expect(classifyRecord(inventory()).status).toBe('accepted')
  })

  it('rejects a fractional or negative quantity', () => {
    expect(classifyRecord(inventory({ quantity: 2.5 })).status).toBe('rejected')
    expect(classifyRecord(inventory({ quantity: -1 })).status).toBe('rejected')
  })

  it('rejects a missing product reference', () => {
    expect(classifyRecord(inventory({ productExternalRef: '' })).status).toBe('rejected')
  })
})

describe('classifyRecord — order', () => {
  it('accepts an order with items and a customer ref', () => {
    expect(classifyRecord(order()).status).toBe('accepted')
  })

  it('flags a walk-in order (no customer ref) for review', () => {
    const result = classifyRecord(order({ customerExternalRef: null }))
    expect(result.status).toBe('review')
    expect((result as { validationErrors: { field: string }[] }).validationErrors.map((e) => e.field)).toContain('customerExternalRef')
  })

  it('rejects an order with no items or a bad item quantity', () => {
    expect(classifyRecord(order({ items: [] })).status).toBe('rejected')
    expect(classifyRecord(order({ items: [{ productExternalRef: 'p-1', quantity: 0 }] })).status).toBe('rejected')
  })

  it('rejects an order exceeding the item cap', () => {
    const many = Array.from({ length: 51 }, () => ({ productExternalRef: 'p-1', quantity: 1 }))
    expect(classifyRecord(order({ items: many })).status).toBe('rejected')
  })

  it('rejects a negative discount', () => {
    expect(classifyRecord(order({ discount: -1 })).status).toBe('rejected')
  })
})
