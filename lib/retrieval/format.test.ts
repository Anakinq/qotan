import { describe, expect, it } from 'vitest'

import type { BusinessContext } from './types'
import { formatBusinessContext, formatSourceList, sourceTypeLabel } from './format'

const businessId = '11111111-1111-1111-1111-111111111111'

function makeContext(overrides: Partial<BusinessContext> = {}): BusinessContext {
  return {
    businessId,
    businessName: "Bella's Kitchen",
    businessSlug: 'bellas-kitchen',
    businessDescription: 'Home of Lagos party food.',
    query: 'Is jollof rice available?',
    intent: 'PRODUCT_AVAILABILITY',
    currentTimeIso: '2026-08-14T12:00:00.000Z',
    timezone: 'Africa/Lagos',
    profile: null,
    hours: [],
    isOpenNow: null,
    delivery: null,
    payment: null,
    faqs: [],
    policies: [],
    knowledge: [],
    products: [],
    orders: [],
    customer: null,
    recommendations: [],
    customerIntelligence: null,
    provenance: [],
    ...overrides,
  }
}

describe('sourceTypeLabel', () => {
  it('maps retrieval source names to human labels', () => {
    expect(sourceTypeLabel('products')).toBe('Product')
    expect(sourceTypeLabel('orders')).toBe('Order')
    expect(sourceTypeLabel('faqs')).toBe('FAQ')
  })
})

describe('formatSourceList', () => {
  it('returns unique labels for verified provenance only', () => {
    const context = makeContext({
      provenance: [
        { sourceType: 'products', sourceId: 'p1', state: 'verified' },
        { sourceType: 'inventory', sourceId: businessId, state: 'verified' },
        { sourceType: 'products', sourceId: 'p2', state: 'verified' },
        { sourceType: 'orders', sourceId: 'o1', state: 'unavailable' },
      ],
    })
    expect(formatSourceList(context)).toEqual(['Inventory', 'Product'])
  })

  it('returns an empty list when nothing is verified', () => {
    expect(formatSourceList(makeContext())).toEqual([])
  })
})

describe('formatBusinessContext', () => {
  it('never leaks raw UUIDs into the rendered context', () => {
    const context = makeContext({
      provenance: [
        { sourceType: 'products', sourceId: 'product-uuid-here', state: 'verified', title: 'Jollof' },
        { sourceType: 'orders', sourceId: 'order-uuid-here', state: 'verified' },
      ],
    })
    const text = formatBusinessContext(context)
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
  })

  it('renders product price and stock state', () => {
    const context = makeContext({
      products: [
        {
          id: 'p1',
          name: 'Jollof Rice',
          description: null,
          sku: 'RIC-JOLLOF-1',
          price: 3500,
          currency: 'NGN',
          availability: 'available',
          status: 'active',
          categoryName: 'Rice',
          stock: { state: 'in_stock', quantity: 12, verified: true },
          matchedBy: 'name',
        },
      ],
    })
    const text = formatBusinessContext(context)
    expect(text).toContain('Jollof Rice')
    expect(text).toContain('3,500.00 NGN')
    expect(text).toContain('in stock (12 available)')
  })

  it('marks stock unknown when inventory is not verified', () => {
    const context = makeContext({
      products: [
        {
          id: 'p1',
          name: 'Jollof Rice',
          description: null,
          sku: null,
          price: 3500,
          currency: 'NGN',
          availability: 'available',
          status: 'active',
          categoryName: null,
          stock: { state: 'unknown', quantity: null, verified: false },
          matchedBy: 'name',
        },
      ],
    })
    expect(formatBusinessContext(context)).toContain('stock unknown')
  })

  it('renders delivery and payment sections', () => {
    const context = makeContext({
      delivery: {
        id: 'd1',
        business_id: businessId,
        delivery_available: true,
        delivery_fee: 1500,
        free_delivery_threshold: 20000,
        estimated_minutes: 45,
        notes: null,
        created_at: '',
        updated_at: '',
      },
      payment: {
        id: 'pay1',
        business_id: businessId,
        accepted_methods: ['transfer', 'cash'],
        bank_name: 'GTB',
        account_name: 'Qotan',
        account_number: '0123456789',
        payment_instructions: 'Use your name as reference.',
        created_at: '',
        updated_at: '',
      },
    })
    const text = formatBusinessContext(context)
    expect(text).toContain('delivery fee: 1,500.00 NGN')
    expect(text).toContain('transfer')
    expect(text).toContain('ending 6789')
    expect(text).not.toContain('0123456789')
  })

  it('redacts the full account number, only showing the tail', () => {
    const context = makeContext({
      payment: {
        id: 'pay1',
        business_id: businessId,
        accepted_methods: [],
        bank_name: 'GTB',
        account_name: 'Qotan',
        account_number: '0123456789',
        payment_instructions: null,
        created_at: '',
        updated_at: '',
      },
    })
    const text = formatBusinessContext(context)
    expect(text).not.toContain('0123456789')
    expect(text).toContain('ending 6789')
  })

  it('renders hours and open state', () => {
    const context = makeContext({
      hours: [
        { dayOfWeek: 1, openTime: '09:00', closeTime: '17:00', isClosed: false, label: null },
        { dayOfWeek: 7, openTime: null, closeTime: null, isClosed: true, label: null },
      ],
      isOpenNow: false,
    })
    const text = formatBusinessContext(context)
    expect(text).toContain('Monday: 09:00 – 17:00')
    expect(text).toContain('Sunday: closed')
    expect(text).toContain('Currently closed.')
  })

  it('renders order numbers without internal ids', () => {
    const context = makeContext({
      customer: { id: 'c1', name: 'Ada' },
      orders: [
        { id: 'o1', orderNumber: 'QTN-20240715-00123', status: 'processing', paymentStatus: 'paid', total: 3500, currency: 'NGN', createdAt: '2026-01-01T00:00:00Z' },
      ],
    })
    const text = formatBusinessContext(context)
    expect(text).toContain('QTN-20240715-00123')
    expect(text).toContain('Ada')
    expect(text).not.toMatch(/o1\b/)
  })

  it('warns when no customer identity is verified', () => {
    const context = makeContext({ orders: [] })
    expect(formatBusinessContext(context)).toContain('No verified customer identity')
  })

  it('renders unavailable sections instead of inventing data', () => {
    const context = makeContext({ intent: 'DELIVERY', delivery: null })
    const text = formatBusinessContext(context)
    expect(text).not.toMatch(/No information available\./i)
    // Delivery is only rendered when present, so absence should not produce a fake fee
    expect(text).not.toContain('delivery fee')
  })

  it('renders businessStateSummary when present', () => {
    const context = makeContext({
      intent: 'UNKNOWN',
      businessStateSummary: {
        profileConfigured: true,
        productCount: 3,
        hoursConfigured: false,
        deliveryConfigured: true,
        paymentConfigured: false,
        policyCount: 0,
        faqCount: 2,
      },
    })
    const text = formatBusinessContext(context)
    expect(text).toContain('Business setup status')
    expect(text).toContain('Profile: configured')
    expect(text).toContain('Products: 3 configured')
    expect(text).toContain('Opening hours: not configured')
    expect(text).toContain('Delivery: configured')
    expect(text).toContain('Payment methods: not configured')
    expect(text).toContain('Policies: 0 configured')
    expect(text).toContain('FAQs: 2 configured')
  })

  it('omits businessStateSummary when absent', () => {
    const context = makeContext({ intent: 'UNKNOWN' })
    const text = formatBusinessContext(context)
    expect(text).not.toContain('Business setup status')
  })

  it('renders all-categories-configured summary', () => {
    const context = makeContext({
      businessStateSummary: {
        profileConfigured: true,
        productCount: 12,
        hoursConfigured: true,
        deliveryConfigured: true,
        paymentConfigured: true,
        policyCount: 3,
        faqCount: 5,
      },
    })
    const text = formatBusinessContext(context)
    expect(text).toContain('Profile: configured')
    expect(text).toContain('Products: 12 configured')
    expect(text).toContain('Opening hours: configured')
    expect(text).toContain('Delivery: configured')
    expect(text).toContain('Payment methods: configured')
    expect(text).toContain('Policies: 3 configured')
    expect(text).toContain('FAQs: 5 configured')
  })
})
