import { describe, expect, it } from 'vitest'

import { NotFoundError } from '@/lib/errors'

import { retrieveBusinessContext } from './orchestrator'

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

interface FakeOptions {
  businesses?: unknown
  tables?: Record<string, unknown>
  rpcs?: Record<string, unknown>
}

function makeSupabase(options: FakeOptions) {
  const tables: Record<string, unknown> = { businesses: options.businesses, ...(options.tables ?? {}) }
  return {
    from: (table: string) => queryable(tables[table]),
    rpc: (name: string) => ({ data: options.rpcs?.[name] ?? null, error: null }) as FakeResponse,
  }
}

const business = {
  id: '11111111-1111-1111-1111-111111111111',
  name: "Bella's Kitchen",
  slug: 'bellas-kitchen',
  description: 'Home of Lagos party food.',
}

const baseTables = {
  products: [],
  business_faqs: [],
  business_policies: [],
  knowledge_chunks: [],
  inventory: [],
  categories: [],
}

function businessRow() {
  return business
}

describe('retrieveBusinessContext', () => {
  it('throws NotFound when the business cannot be read', async () => {
    const supabase = makeSupabase({ businesses: null, tables: baseTables })
    await expect(
      retrieveBusinessContext({ supabase: supabase as never, businessId: business.id, query: 'Do you deliver?' }),
    ).rejects.toThrow(NotFoundError)
  })

  it('returns an empty context for a GREETING intent without hitting sources', async () => {
    const supabase = makeSupabase({ businesses: businessRow(), tables: baseTables })
    const context = await retrieveBusinessContext({ supabase: supabase as never, businessId: business.id, query: 'hello' })
    expect(context.intent).toBe('GREETING')
    expect(context.products).toEqual([])
    expect(context.provenance).toEqual([])
  })

  it('classifies product queries and retrieves products with stock', async () => {
    const supabase = makeSupabase({
      businesses: businessRow(),
      tables: {
        ...baseTables,
        products: [
          {
            id: 'p1',
            name: 'Jollof Rice',
            sku: 'RIC-JOLLOF-1',
            price: 3500,
            currency: 'NGN',
            status: 'active',
            availability: 'available',
            category_id: null,
          },
        ],
        inventory: [{ product_id: 'p1', quantity: 4, low_stock_threshold: 5 }],
      },
    })
    const context = await retrieveBusinessContext({ supabase: supabase as never, businessId: business.id, query: 'Is jollof rice available?' })
    expect(context.intent).toBe('PRODUCT_AVAILABILITY')
    expect(context.products).toHaveLength(1)
    expect(context.products[0].stock.state).toBe('low_stock')
    expect(context.provenance.some((p) => p.sourceType === 'products' && p.state === 'verified')).toBe(true)
  })

  it('marks unavailable sources in provenance', async () => {
    const supabase = makeSupabase({ businesses: businessRow(), tables: baseTables })
    const context = await retrieveBusinessContext({ supabase: supabase as never, businessId: business.id, query: 'What is the price of pizza?' })
    expect(context.intent).toBe('PRODUCT_PRICE')
    expect(context.products).toEqual([])
    expect(context.provenance.some((p) => p.sourceType === 'products' && p.state === 'unavailable')).toBe(true)
  })

  it('retrieves hours and open status for BUSINESS_HOURS', async () => {
    const supabase = makeSupabase({
      businesses: businessRow(),
      tables: {
        ...baseTables,
        business_hours: [
          { id: 'h1', day_of_week: 1, open_time: '09:00', close_time: '17:00', is_closed: false, label: null },
        ],
      },
      rpcs: { is_business_open: { ok: true, open: true } },
    })
    const context = await retrieveBusinessContext({ supabase: supabase as never, businessId: business.id, query: 'Are you open now?' })
    expect(context.intent).toBe('BUSINESS_HOURS')
    expect(context.hours).toHaveLength(1)
    expect(context.isOpenNow).toBe(true)
  })

  it('retrieves delivery information', async () => {
    const supabase = makeSupabase({
      businesses: businessRow(),
      tables: {
        ...baseTables,
        business_delivery: { id: 'd1', delivery_available: true, delivery_fee: 1500, free_delivery_threshold: 20000, estimated_minutes: 45, notes: null },
      },
    })
    const context = await retrieveBusinessContext({ supabase: supabase as never, businessId: business.id, query: 'Do you deliver?' })
    expect(context.intent).toBe('DELIVERY')
    expect(context.delivery?.delivery_fee).toBe(1500)
    expect(context.provenance.some((p) => p.sourceType === 'delivery' && p.state === 'verified')).toBe(true)
  })

  it('retrieves payment information', async () => {
    const supabase = makeSupabase({
      businesses: businessRow(),
      tables: {
        ...baseTables,
        business_payment_info: { id: 'pay1', accepted_methods: ['transfer', 'cash'], bank_name: 'GTB', account_name: 'Qotan', account_number: '0123456789', payment_instructions: null },
      },
    })
    const context = await retrieveBusinessContext({ supabase: supabase as never, businessId: business.id, query: 'What payment methods do you accept?' })
    expect(context.intent).toBe('PAYMENT')
    expect(context.payment?.accepted_methods).toContain('transfer')
  })

  it('retrieves faqs and knowledge for FAQ intent', async () => {
    const supabase = makeSupabase({
      businesses: businessRow(),
      tables: {
        ...baseTables,
        business_faqs: [
          { id: 'f1', question: 'Can I reserve a table?', answer: 'Yes.', category: null, position: 1, is_active: true },
        ],
      },
    })
    const context = await retrieveBusinessContext({ supabase: supabase as never, businessId: business.id, query: 'Can I make a reservation?' })
    expect(context.intent).toBe('FAQ')
    expect(context.faqs).toHaveLength(1)
    expect(context.faqs[0].title).toBe('Can I reserve a table?')
  })

  it('retrieves policies for RETURN_POLICY intent', async () => {
    const supabase = makeSupabase({
      businesses: businessRow(),
      tables: {
        ...baseTables,
        business_policies: [
          { id: 'pol1', type: 'return', title: 'Returns', content: '14 day returns.', is_active: true },
        ],
      },
    })
    const context = await retrieveBusinessContext({ supabase: supabase as never, businessId: business.id, query: 'What is your return policy?' })
    expect(context.intent).toBe('RETURN_POLICY')
    expect(context.policies).toHaveLength(1)
  })

  it('retrieves orders only for the verified customer', async () => {
    const supabase = makeSupabase({
      businesses: businessRow(),
      tables: {
        ...baseTables,
        customers: { id: 'c1', name: 'Ada' },
        orders: {
          id: 'o1',
          order_number: 'QTN-20240715-00123',
          status: 'processing',
          payment_status: 'paid',
          total: 3500,
          currency: 'NGN',
          created_at: '2026-01-01T00:00:00Z',
        },
      },
    })
    const context = await retrieveBusinessContext({
      supabase: supabase as never,
      businessId: business.id,
      query: 'What is the status of my order QTN-20240715-00123?',
      customerId: 'c1',
    })
    expect(context.intent).toBe('ORDER_STATUS')
    expect(context.customer?.name).toBe('Ada')
    expect(context.orders).toHaveLength(1)
    expect(context.orders[0].orderNumber).toBe('QTN-20240715-00123')
  })

  it('never retrieves orders without a verified customer identity', async () => {
    const supabase = makeSupabase({
      businesses: businessRow(),
      tables: {
        ...baseTables,
        customers: { id: 'c1', name: 'Ada' },
        orders: [
          { id: 'o1', order_number: 'QTN-20240715-00123', status: 'processing', payment_status: 'paid', total: 3500, currency: 'NGN', created_at: '2026-01-01T00:00:00Z' },
        ],
      },
    })
    const context = await retrieveBusinessContext({ supabase: supabase as never, businessId: business.id, query: 'What is the status of my order QTN-20240715-00123?' })
    expect(context.orders).toEqual([])
    expect(context.customer).toBeNull()
    expect(context.provenance.some((p) => p.sourceType === 'orders' && p.state === 'unavailable')).toBe(true)
  })

  it('sets a deterministic currentTimeIso from the now input', async () => {
    const supabase = makeSupabase({ businesses: businessRow(), tables: baseTables })
    const now = new Date('2026-08-14T12:00:00.000Z')
    const context = await retrieveBusinessContext({ supabase: supabase as never, businessId: business.id, query: 'hello', now })
    expect(context.currentTimeIso).toBe('2026-08-14T12:00:00.000Z')
  })

  it('returns businessStateSummary for any intent when isManager is true', async () => {
    const supabase = makeSupabase({
      businesses: businessRow(),
      tables: {
        ...baseTables,
        business_profiles: [{ id: 'prof1' }],
        business_hours: [{ id: 'h1' }],
        business_delivery: [{ id: 'd1' }],
        business_payment_info: [{ id: 'p1' }],
        business_policies: [{ id: 'pol1' }],
        business_faqs: [{ id: 'f1' }],
      },
    })
    const context = await retrieveBusinessContext({
      supabase: supabase as never,
      businessId: business.id,
      query: 'fix my account',
      isManager: true,
    })
    expect(context.intent).toBe('UNKNOWN')
    expect(context.businessStateSummary).toBeDefined()
    expect(context.businessStateSummary!.profileConfigured).toBe(true)
    expect(context.businessStateSummary!.hoursConfigured).toBe(true)
    expect(context.businessStateSummary!.deliveryConfigured).toBe(true)
    expect(context.businessStateSummary!.paymentConfigured).toBe(true)
    expect(context.businessStateSummary!.policyCount).toBe(1)
    expect(context.businessStateSummary!.faqCount).toBe(1)
  })

  it('does NOT return businessStateSummary for UNKNOWN intent when isManager is false', async () => {
    const supabase = makeSupabase({ businesses: businessRow(), tables: baseTables })
    const context = await retrieveBusinessContext({
      supabase: supabase as never,
      businessId: business.id,
      query: 'fix my account',
      isManager: false,
    })
    expect(context.intent).toBe('UNKNOWN')
    expect(context.businessStateSummary).toBeUndefined()
  })

  it('does NOT return businessStateSummary for UNKNOWN intent when isManager is omitted', async () => {
    const supabase = makeSupabase({ businesses: businessRow(), tables: baseTables })
    const context = await retrieveBusinessContext({
      supabase: supabase as never,
      businessId: business.id,
      query: 'reset the thing',
    })
    expect(context.intent).toBe('UNKNOWN')
    expect(context.businessStateSummary).toBeUndefined()
  })

  it('returns businessStateSummary for known intents when isManager is true', async () => {
    const supabase = makeSupabase({
      businesses: businessRow(),
      tables: {
        ...baseTables,
        business_profiles: [{ id: 'prof1' }],
        business_hours: [{ id: 'h1' }],
      },
    })
    const context = await retrieveBusinessContext({
      supabase: supabase as never,
      businessId: business.id,
      query: 'Are you open now?',
      isManager: true,
    })
    expect(context.intent).toBe('BUSINESS_HOURS')
    expect(context.businessStateSummary).toBeDefined()
  })

  it('businessStateSummary counts products as zero when no active products exist', async () => {
    const supabase = makeSupabase({ businesses: businessRow(), tables: baseTables })
    const context = await retrieveBusinessContext({
      supabase: supabase as never,
      businessId: business.id,
      query: 'restore everything',
      isManager: true,
    })
    expect(context.intent).toBe('UNKNOWN')
    expect(context.businessStateSummary).toBeDefined()
    expect(context.businessStateSummary!.productCount).toBe(0)
    expect(context.businessStateSummary!.profileConfigured).toBe(false)
    expect(context.businessStateSummary!.hoursConfigured).toBe(false)
    expect(context.businessStateSummary!.deliveryConfigured).toBe(false)
    expect(context.businessStateSummary!.paymentConfigured).toBe(false)
    expect(context.businessStateSummary!.policyCount).toBe(0)
    expect(context.businessStateSummary!.faqCount).toBe(0)
  })
})
