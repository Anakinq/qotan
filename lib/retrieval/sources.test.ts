import { describe, expect, it } from 'vitest'

import {
  getCustomerData,
  getCustomerOrders,
  getHoursData,
  getOrderByNumber,
  getPaymentData,
  searchKnowledgeBundle,
  searchProducts,
} from './sources'

interface FakeResponse {
  data: unknown
  error: { message: string } | null
}

interface FakeQueryable {
  data: unknown
  error: { message: string } | null
  maybeSingle: () => FakeResponse
  single: () => FakeResponse
  select: () => FakeQueryable
  eq: () => FakeQueryable
  or: () => FakeQueryable
  order: () => FakeQueryable
  limit: () => FakeQueryable
  is: () => FakeQueryable
  in: () => FakeQueryable
}

function queryable(data: unknown): FakeQueryable {
  const chain = {} as FakeQueryable
  chain.data = data
  chain.error = null
  chain.maybeSingle = () => ({ data, error: null })
  chain.single = () => ({ data, error: null })
  for (const method of ['select', 'eq', 'or', 'order', 'limit', 'is', 'in'] as const) {
    chain[method] = () => chain
  }
  return chain
}

function fakeSupabase(tables: Record<string, unknown>) {
  return {
    from: (table: string) => queryable(tables[table]),
    rpc: () => ({ data: null, error: null }) as FakeResponse,
  }
}

const businessId = '11111111-1111-1111-1111-111111111111'

describe('searchProducts', () => {
  it('maps product rows with inventory and category', async () => {
    const supabase = fakeSupabase({
      products: [
        {
          id: 'p1',
          business_id: businessId,
          category_id: 'c1',
          name: 'Jollof Rice',
          description: 'Smoky party jollof',
          sku: 'RIC-JOLLOF-1',
          price: 3500,
          currency: 'NGN',
          images: [],
          status: 'active',
          availability: 'available',
        },
      ],
      inventory: [{ product_id: 'p1', quantity: 12, low_stock_threshold: 5 }],
      categories: [{ id: 'c1', name: 'Rice' }],
    })

    const result = await searchProducts(supabase as never, businessId, 'jollof')
    expect(result.products).toHaveLength(1)
    const product = result.products[0]
    expect(product.name).toBe('Jollof Rice')
    expect(product.price).toBe(3500)
    expect(product.categoryName).toBe('Rice')
    expect(product.stock).toEqual({ state: 'in_stock', quantity: 12, verified: true })
  })

  it('marks out-of-stock and low-stock products', async () => {
    const supabase = fakeSupabase({
      products: [
        { id: 'p1', name: 'A', status: 'active', availability: 'available' },
        { id: 'p2', name: 'B', status: 'active', availability: 'available' },
      ],
      inventory: [
        { product_id: 'p1', quantity: 0, low_stock_threshold: 5 },
        { product_id: 'p2', quantity: 2, low_stock_threshold: 5 },
      ],
    })
    const result = await searchProducts(supabase as never, businessId, 'fresh items')
    expect(result.products[0].stock.state).toBe('out_of_stock')
    expect(result.products[1].stock.state).toBe('low_stock')
  })

  it('handles missing inventory as unverified', async () => {
    const supabase = fakeSupabase({
      products: [{ id: 'p1', name: 'A', status: 'active', availability: 'available' }],
      inventory: [],
    })
    const result = await searchProducts(supabase as never, businessId, 'fresh items')
    expect(result.products[0].stock.verified).toBe(false)
    expect(result.products[0].stock.state).toBe('unknown')
  })
})

describe('getHoursData', () => {
  it('maps rows and masks times for closed days', async () => {
    const supabase = fakeSupabase({
      business_hours: [
        { id: 'h1', business_id: businessId, day_of_week: 1, open_time: '09:00', close_time: '17:00', is_closed: false, label: 'Mon' },
        { id: 'h2', business_id: businessId, day_of_week: 7, open_time: '00:00', close_time: '00:00', is_closed: true, label: null },
      ],
    })
    const hours = await getHoursData(supabase as never, businessId)
    expect(hours).toHaveLength(2)
    expect(hours[0]).toEqual({ dayOfWeek: 1, openTime: '09:00', closeTime: '17:00', isClosed: false, label: 'Mon' })
    expect(hours[1]).toEqual({ dayOfWeek: 7, openTime: null, closeTime: null, isClosed: true, label: null })
  })
})

describe('getCustomerData', () => {
  it('returns null without a customer id', async () => {
    const supabase = fakeSupabase({})
    expect(await getCustomerData(supabase as never, businessId, null)).toBeNull()
  })

  it('returns the customer when found', async () => {
    const supabase = fakeSupabase({ customers: { id: 'c1', name: 'Ada' } })
    expect(await getCustomerData(supabase as never, businessId, 'c1')).toEqual({ id: 'c1', name: 'Ada' })
  })
})

describe('getCustomerOrders', () => {
  it('returns no orders without a customer id', async () => {
    const supabase = fakeSupabase({})
    expect(await getCustomerOrders(supabase as never, businessId, null)).toEqual([])
  })

  it('maps order rows', async () => {
    const supabase = fakeSupabase({
      orders: [
        { id: 'o1', order_number: 'QTN-20240715-00123', status: 'processing', payment_status: 'paid', total: 3500, currency: 'NGN', created_at: '2026-01-01T00:00:00Z' },
      ],
    })
    const orders = await getCustomerOrders(supabase as never, businessId, 'c1')
    expect(orders[0].orderNumber).toBe('QTN-20240715-00123')
    expect(orders[0].status).toBe('processing')
  })
})

describe('getOrderByNumber', () => {
  it('returns null without a customer id', async () => {
    const supabase = fakeSupabase({})
    expect(await getOrderByNumber(supabase as never, businessId, null, 'QTN-20240715-00123')).toBeNull()
  })

  it('returns the matched order', async () => {
    const supabase = fakeSupabase({
      orders: { id: 'o1', order_number: 'QTN-20240715-00123', status: 'ready', payment_status: 'paid', total: 3500, currency: 'NGN', created_at: '2026-01-01T00:00:00Z' },
    })
    const order = await getOrderByNumber(supabase as never, businessId, 'c1', 'QTN-20240715-00123')
    expect(order?.orderNumber).toBe('QTN-20240715-00123')
  })
})

describe('getPaymentData', () => {
  it('returns payment info when present', async () => {
    const supabase = fakeSupabase({
      business_payment_info: { id: 'pay1', business_id: businessId, accepted_methods: ['transfer', 'cash'], bank_name: 'GTB', account_name: 'Qotan', account_number: '0123456789', payment_instructions: 'Use your name as reference.' },
    })
    const payment = await getPaymentData(supabase as never, businessId)
    expect(payment?.accepted_methods).toContain('transfer')
  })
})

describe('searchKnowledgeBundle', () => {
  it('partitions knowledge results by source type', async () => {
    const supabase = fakeSupabase({
      business_faqs: [],
      business_policies: [],
      knowledge_chunks: [],
    })
    const bundle = await searchKnowledgeBundle(supabase as never, businessId, 'anything', 2)
    expect(Array.isArray(bundle.faqs)).toBe(true)
    expect(Array.isArray(bundle.policies)).toBe(true)
    expect(Array.isArray(bundle.knowledge)).toBe(true)
    expect(bundle.faqs).toHaveLength(0)
  })

  it('maps faq rows into knowledge items', async () => {
    const supabase = fakeSupabase({
      business_faqs: [
        { id: 'f1', question: 'Do you deliver?', answer: 'Yes, within Lagos.', category: null, position: 1, is_active: true },
      ],
      business_policies: [],
      knowledge_chunks: [],
    })
    const bundle = await searchKnowledgeBundle(supabase as never, businessId, 'deliver', 2)
    expect(bundle.faqs).toHaveLength(1)
    expect(bundle.faqs[0].contentType).toBe('faq')
    expect(bundle.faqs[0].title).toBe('Do you deliver?')
  })
})
