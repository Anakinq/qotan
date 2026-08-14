import { describe, expect, it } from 'vitest'

import {
  businessProfileUpdateSchema,
  businessSchema,
  businessHoursCreateSchema,
  categoryCreateSchema,
  categoryUpdateSchema,
  customerCreateSchema,
  customerUpdateSchema,
  deliveryConfigSchema,
  deliveryZoneCreateSchema,
  faqCreateSchema,
  faqListQuerySchema,
  inventoryUpdateSchema,
  knowledgeSearchSchema,
  orderCreateSchema,
  orderItemInputSchema,
  orderUpdateSchema,
  paymentInfoSchema,
  policyCreateSchema,
  productCreateSchema,
  productListQuerySchema,
  productUpdateSchema,
  signInSchema,
  signUpSchema,
} from '@/lib/validation/schemas'

describe('validation schemas', () => {
  it('accepts a valid sign-in payload', () => {
    const result = signInSchema.safeParse({
      email: 'owner@qotan.app',
      password: 'supersecret1',
    })

    expect(result.success).toBe(true)
  })

  it('rejects an invalid email', () => {
    const result = signInSchema.safeParse({
      email: 'not-an-email',
      password: 'supersecret1',
    })

    expect(result.success).toBe(false)
  })

  it('accepts a valid business payload with an explicit slug', () => {
    const result = businessSchema.safeParse({
      name: 'Zuma Collections',
      slug: 'zuma-collections',
      description: 'Fashion and accessories store',
    })

    expect(result.success).toBe(true)
  })

  it('accepts a business payload without a slug (server generates it)', () => {
    const result = businessSchema.safeParse({
      name: 'Zuma Collections',
    })

    expect(result.success).toBe(true)
  })

  it('rejects invalid business slug', () => {
    const result = businessSchema.safeParse({
      name: 'Zuma Collections',
      slug: 'Zuma Collections',
    })

    expect(result.success).toBe(false)
  })

  it('accepts a valid sign-up payload', () => {
    const result = signUpSchema.safeParse({
      email: 'hello@qotan.app',
      password: 'supersecret1',
      fullName: 'Sarah Okafor',
    })

    expect(result.success).toBe(true)
  })

  it('accepts a sign-up payload with an optional business name', () => {
    const result = signUpSchema.safeParse({
      email: 'hello@qotan.app',
      password: 'supersecret1',
      fullName: 'Sarah Okafor',
      businessName: 'Zuma Collections',
    })

    expect(result.success).toBe(true)
  })
})

describe('product and category schemas', () => {
  it('accepts a valid product payload', () => {
    const result = productCreateSchema.safeParse({
      name: 'Cotton tote bag',
      price: 4500,
      currency: 'NGN',
    })

    expect(result.success).toBe(true)
  })

  it('rejects a product with a negative price', () => {
    const result = productCreateSchema.safeParse({ name: 'Bag', price: -1 })

    expect(result.success).toBe(false)
  })

  it('rejects a product without a name', () => {
    const result = productCreateSchema.safeParse({ price: 100 })

    expect(result.success).toBe(false)
  })

  it('accepts an update changing only the status', () => {
    const result = productUpdateSchema.safeParse({ status: 'archived' })

    expect(result.success).toBe(true)
  })

  it('rejects an empty product update', () => {
    const result = productUpdateSchema.safeParse({})

    expect(result.success).toBe(false)
  })

  it('coerces query params into page numbers', () => {
    const result = productListQuerySchema.safeParse({ page: '2', pageSize: '50' })

    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.page).toBe(2)
      expect(result.data.pageSize).toBe(50)
    }
  })

  it('rejects a page size above 100', () => {
    const result = productListQuerySchema.safeParse({ pageSize: '101' })

    expect(result.success).toBe(false)
  })

  it('accepts a valid category and rejects an empty name', () => {
    expect(categoryCreateSchema.safeParse({ name: 'Bags' }).success).toBe(true)
    expect(categoryCreateSchema.safeParse({ name: '  ' }).success).toBe(false)
  })

  it('requires at least one field on a category update', () => {
    expect(categoryUpdateSchema.safeParse({}).success).toBe(false)
    expect(categoryUpdateSchema.safeParse({ status: 'inactive' }).success).toBe(true)
  })
})

describe('inventory schemas', () => {
  it('accepts a delta with a movement type', () => {
    const result = inventoryUpdateSchema.safeParse({ delta: 5, movementType: 'RESTOCK', reason: 'delivery' })

    expect(result.success).toBe(true)
  })

  it('rejects a delta without a movement type', () => {
    const result = inventoryUpdateSchema.safeParse({ delta: 5 })

    expect(result.success).toBe(false)
  })

  it('rejects a zero delta', () => {
    const result = inventoryUpdateSchema.safeParse({ delta: 0, movementType: 'MANUAL_ADJUSTMENT' })

    expect(result.success).toBe(false)
  })

  it('accepts a threshold-only update', () => {
    const result = inventoryUpdateSchema.safeParse({ lowStockThreshold: 10 })

    expect(result.success).toBe(true)
  })

  it('rejects a fractional quantity', () => {
    const result = inventoryUpdateSchema.safeParse({ delta: 1.5, movementType: 'RESTOCK' })

    expect(result.success).toBe(false)
  })
})

describe('customer schemas', () => {
  it('accepts a customer with only a name', () => {
    const result = customerCreateSchema.safeParse({ name: 'Ada Obi' })

    expect(result.success).toBe(true)
  })

  it('rejects an invalid email', () => {
    const result = customerCreateSchema.safeParse({ name: 'Ada Obi', email: 'not-an-email' })

    expect(result.success).toBe(false)
  })

  it('accepts an update clearing optional fields', () => {
    const result = customerUpdateSchema.safeParse({ phone: null, email: null })

    expect(result.success).toBe(true)
  })

  it('rejects an empty customer update', () => {
    const result = customerUpdateSchema.safeParse({})

    expect(result.success).toBe(false)
  })
})

describe('order schemas', () => {
  it('rejects an order item with zero quantity', () => {
    const result = orderItemInputSchema.safeParse({ productId: '00000000-0000-0000-0000-000000000000', quantity: 0 })

    expect(result.success).toBe(false)
  })

  it('rejects an order with no items', () => {
    const result = orderCreateSchema.safeParse({ customerId: '00000000-0000-0000-0000-000000000000', items: [] })

    expect(result.success).toBe(false)
  })

  it('accepts a valid order payload with default discount', () => {
    const result = orderCreateSchema.safeParse({
      customerId: '00000000-0000-0000-0000-000000000000',
      items: [{ productId: '00000000-0000-0000-0000-000000000001', quantity: 2 }],
    })

    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.discount).toBe(0)
      expect(result.data.currency).toBe('NGN')
    }
  })

  it('rejects a negative discount', () => {
    const result = orderCreateSchema.safeParse({
      customerId: '00000000-0000-0000-0000-000000000000',
      items: [{ productId: '00000000-0000-0000-0000-000000000001', quantity: 1 }],
      discount: -50,
    })

    expect(result.success).toBe(false)
  })

  it('rejects an order update with both status and payment status', () => {
    const result = orderUpdateSchema.safeParse({ status: 'confirmed', paymentStatus: 'paid' })

    expect(result.success).toBe(false)
  })

  it('accepts a notes-only order update', () => {
    const result = orderUpdateSchema.safeParse({ notes: 'Call to confirm address' })

    expect(result.success).toBe(true)
  })

  it('rejects an empty order update', () => {
    const result = orderUpdateSchema.safeParse({})

    expect(result.success).toBe(false)
  })
})

describe('Phase 3 knowledge schemas', () => {
  it('accepts a valid business profile update', () => {
    const result = businessProfileUpdateSchema.safeParse({
      phone: '+2348012345678',
      email: 'hello@zuma.example',
      website: 'https://zuma.example',
      country: 'NG',
      currency: 'NGN',
      timezone: 'Africa/Lagos',
    })

    expect(result.success).toBe(true)
  })

  it('rejects an invalid website and short country code', () => {
    const result = businessProfileUpdateSchema.safeParse({ website: 'zuma.example', country: 'N' })

    expect(result.success).toBe(false)
  })

  it('rejects an empty profile update', () => {
    const result = businessProfileUpdateSchema.safeParse({})

    expect(result.success).toBe(false)
  })

  it('accepts valid business hours', () => {
    const result = businessHoursCreateSchema.safeParse({ dayOfWeek: 3, openTime: '09:00', closeTime: '17:00', label: 'Standard' })

    expect(result.success).toBe(true)
  })

  it('rejects hours with an out-of-range day and malformed time', () => {
    const result = businessHoursCreateSchema.safeParse({ dayOfWeek: 8, openTime: '9am', closeTime: '17:00' })

    expect(result.success).toBe(false)
  })

  it('accepts a delivery configuration', () => {
    const result = deliveryConfigSchema.safeParse({ deliveryAvailable: true, deliveryFee: 1500, freeDeliveryThreshold: null })

    expect(result.success).toBe(true)
  })

  it('rejects a negative delivery fee', () => {
    const result = deliveryConfigSchema.safeParse({ deliveryFee: -5 })

    expect(result.success).toBe(false)
  })

  it('accepts a delivery zone', () => {
    const result = deliveryZoneCreateSchema.safeParse({ name: 'Surulere', fee: 1200, estimatedMinutes: 45 })

    expect(result.success).toBe(true)
  })

  it('accepts payment info with a valid account number', () => {
    const result = paymentInfoSchema.safeParse({ acceptedMethods: ['Bank transfer', 'Card'], bankName: 'GTBank', accountName: 'Zuma Ltd', accountNumber: '0123456789' })

    expect(result.success).toBe(true)
  })

  it('rejects a malformed account number', () => {
    const result = paymentInfoSchema.safeParse({ accountNumber: 'ABC123' })

    expect(result.success).toBe(false)
  })

  it('accepts a valid FAQ', () => {
    const result = faqCreateSchema.safeParse({ question: 'How long does delivery take?', answer: 'Usually 24 hours.', category: 'Delivery' })

    expect(result.success).toBe(true)
  })

  it('rejects an FAQ without an answer', () => {
    const result = faqCreateSchema.safeParse({ question: 'How long does delivery take?' })

    expect(result.success).toBe(false)
  })

  it('accepts a valid policy', () => {
    const result = policyCreateSchema.safeParse({ type: 'refund', title: 'Refund policy', content: 'Full refunds within 7 days.' })

    expect(result.success).toBe(true)
  })

  it('rejects an unsupported policy type', () => {
    const result = policyCreateSchema.safeParse({ type: 'legal', title: 'Legal', content: 'n/a' })

    expect(result.success).toBe(false)
  })

  it('parses paginated list queries with defaults', () => {
    const result = faqListQuerySchema.safeParse({ status: 'active' })

    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.page).toBe(1)
      expect(result.data.pageSize).toBe(25)
    }
  })

  it('accepts a knowledge search query', () => {
    const result = knowledgeSearchSchema.safeParse({ query: 'refund policy', limit: 10 })

    expect(result.success).toBe(true)
  })

  it('rejects an empty knowledge search query', () => {
    const result = knowledgeSearchSchema.safeParse({ query: '   ' })

    expect(result.success).toBe(false)
  })
})
