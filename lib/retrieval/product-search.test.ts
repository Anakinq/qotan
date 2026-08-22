import { describe, expect, it } from 'vitest'

import { searchProducts } from './sources'
import { buildProductPriceResponse } from '@/lib/deterministic/templates'

interface TrackedCall {
  table: string
  filters: Record<string, string>
  orCondition: string | null
}

/** business_id → table name → rows */
type RowsByKey = Record<string, Record<string, Record<string, unknown>[]>>

function productRow(overrides: Record<string, unknown>) {
  return {
    id: overrides.id ?? 'p',
    business_id: overrides.business_id,
    name: overrides.name ?? '',
    description: overrides.description ?? null,
    sku: overrides.sku ?? null,
    price: overrides.price ?? 1000,
    currency: 'NGN',
    status: 'active',
    availability: 'available',
    category_id: null,
  }
}

/** Emulates PostgREST `.or("col.ilike.%term%,...")` evaluation over fixture rows. */
function rowMatchesCondition(row: Record<string, unknown>, condition: string): boolean {
  const match = /^([a-z_]+)\.ilike\.(.+)$/i.exec(condition)
  if (!match) return false
  const column = match[1]
  let needle = match[2]
  if (needle.startsWith('%')) needle = needle.slice(1)
  if (needle.endsWith('%')) needle = needle.slice(0, -1)
  needle = needle.replace(/\\(%|_)/g, '$1').toLowerCase()
  return String(row[column] ?? '').toLowerCase().includes(needle)
}

/**
 * Fake Supabase that emulates RLS: a query only ever sees rows whose
 * business_id equals the business_id filter on THAT call, and records every
 * products-table call so tests can assert tenant scoping.
 */
function makeRlsSupabase(rowsByBusiness: RowsByKey) {
  const calls: TrackedCall[] = []

  function chain(table: string) {
    const record: TrackedCall = { table, filters: {}, orCondition: null }
    calls.push(record)

    const state = {
      select: () => state,
      eq(key: string, value: string) {
        record.filters[key] = value
        return state
      },
      is: () => state,
      in: () => state,
      or(condition: string) {
        record.orCondition = condition
        return state
      },
      order: () => state,
      limit: () => state,
      get data() {
        if (table === 'products' || table === 'inventory' || table === 'categories') {
          const businessId = record.filters.business_id
          const rows = rowsByBusiness[businessId]?.[table] ?? []
          if (!record.orCondition) return rows
          const conditions = record.orCondition.split(',')
          return rows.filter((row) => conditions.some((condition) => rowMatchesCondition(row, condition)))
        }
        return []
      },
      error: null,
    }
    return state
  }

  return {
    from: (table: string) => chain(table),
    rpc: () => ({ data: null, error: null }),
    calls,
  }
}

const BUSINESS_A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const BUSINESS_B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'

describe('searchProducts term matching', () => {
  const catalog = [
    productRow({ id: 'p1', name: 'Jollof Rice', price: 3500, sku: 'RIC-JOLLOF-1', description: 'Smoky party jollof' }),
    productRow({ id: 'p2', name: 'Party Jollof', price: 12000, sku: null, description: null }),
    productRow({ id: 'p3', name: 'Jollof Family Pack', price: 9000, sku: null, description: null }),
    productRow({ id: 'p4', name: 'Chicken Suya', price: 3000, sku: 'CHK-SUYA-2', description: 'Grilled chicken' }),
  ]

  function supabaseWithCatalog() {
    return makeRlsSupabase({
      [BUSINESS_A]: { products: catalog.map((row) => ({ ...row, business_id: BUSINESS_A })), inventory: [], categories: [] },
    })
  }

  it.each([
    'How much is Jollof Rice?',
    "What's the price of Jollof Rice?",
    'Do you have Jollof Rice?',
    'Is Jollof Rice available?',
    'How many Jollof Rice do you have?',
    'Tell me about Jollof Rice',
  ])('finds the exact product for: %s', async (query) => {
    const supabase = supabaseWithCatalog()
    const result = await searchProducts(supabase as never, BUSINESS_A, query)
    expect(result.products).toHaveLength(1)
    expect(result.products[0].name).toBe('Jollof Rice')
    expect(result.products[0].price).toBe(3500)
  })

  it('does not let weak partials shadow a phrase match', async () => {
    // "party jollof" exactly names "Party Jollof"; "Jollof Rice" merely
    // contains one term and must not create a false ambiguity.
    const supabase = supabaseWithCatalog()
    const result = await searchProducts(supabase as never, BUSINESS_A, 'How much is party jollof?')
    expect(result.products).toHaveLength(1)
    expect(result.products[0].name).toBe('Party Jollof')
  })

  it('keeps genuine ties so the template can ask which product is meant', async () => {
    const supabase = supabaseWithCatalog()
    // Bare "jollof" ties across three products — no arbitrary winner.
    const result = await searchProducts(supabase as never, BUSINESS_A, 'How much is jollof?')
    const names = result.products.map((product) => product.name).sort()
    expect(names).toEqual(['Jollof Family Pack', 'Jollof Rice', 'Party Jollof'])
  })

  it('issues no database query when there are zero meaningful terms', async () => {
    const supabase = supabaseWithCatalog()
    const before = supabase.calls.length
    const result = await searchProducts(supabase as never, BUSINESS_A, 'What is your refund policy?')
    expect(result.products).toEqual([])
    expect(result.stockByProduct).toEqual({})
    const productCalls = supabase.calls.slice(before).filter((call) => call.table === 'products')
    expect(productCalls).toHaveLength(0)
  })

  it('escapes wildcard characters inside terms', async () => {
    const supabase = supabaseWithCatalog()
    await searchProducts(supabase as never, BUSINESS_A, 'How much is 100% jollof?')
    const productCall = supabase.calls.find((call) => call.table === 'products')
    expect(productCall?.orCondition).not.toContain('%25%') // sanity
    expect(productCall?.orCondition).toContain('\\%')
  })

  it('marks SKU matches via extracted SKUs', async () => {
    const supabase = supabaseWithCatalog()
    const result = await searchProducts(supabase as never, BUSINESS_A, 'Do you have CHK-SUYA-2 in stock?')
    expect(result.products).toHaveLength(1)
    expect(result.products[0].name).toBe('Chicken Suya')
  })

  it('feeds tied candidates into the deterministic clarification instead of guessing', async () => {
    const supabase = supabaseWithCatalog()
    const result = await searchProducts(supabase as never, BUSINESS_A, 'How much is jollof?')
    if (result.products.length > 1) {
      const response = buildProductPriceResponse(result.products, 'How much is jollof?')
      expect(response.handled).toBe(true)
      expect(response.confidence).toBe('high')
      expect(response.response).toContain('Which one do you mean?')
    }
    expect(result.products.length).toBeGreaterThan(1)
  })
})

describe('searchProducts tenant isolation', () => {
  it('never returns Business A products to Business B', async () => {
    const supabase = makeRlsSupabase({
      [BUSINESS_A]: {
        products: [productRow({ id: 'a1', business_id: BUSINESS_A, name: 'Jollof Rice', price: 3500 })],
        inventory: [],
        categories: [],
      },
      [BUSINESS_B]: {
        products: [productRow({ id: 'b1', business_id: BUSINESS_B, name: 'Banga Soup', price: 2500 })],
        inventory: [],
        categories: [],
      },
    })

    const resultA = await searchProducts(supabase as never, BUSINESS_A, 'How much is Jollof Rice?')
    expect(resultA.products.map((product) => product.id)).toEqual(['a1'])

    const resultB = await searchProducts(supabase as never, BUSINESS_B, 'How much is Banga Soup?')
    expect(resultB.products.map((product) => product.id)).toEqual(['b1'])

    // Business B asking about A's product sees nothing of A's.
    const crossAttempt = await searchProducts(supabase as never, BUSINESS_B, 'How much is Jollof Rice?')
    expect(crossAttempt.products).toEqual([])
  })

  it('scopes every products query to the caller business_id', async () => {
    const supabase = makeRlsSupabase({
      [BUSINESS_B]: { products: [], inventory: [], categories: [] },
    })
    await searchProducts(supabase as never, BUSINESS_B, 'Do you have banga soup?')
    const productCalls = supabase.calls.filter((call) => call.table === 'products')
    expect(productCalls.length).toBeGreaterThan(0)
    for (const call of productCalls) {
      expect(call.filters.business_id).toBe(BUSINESS_B)
    }
  })
})
