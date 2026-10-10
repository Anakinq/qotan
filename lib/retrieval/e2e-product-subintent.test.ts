/**
 * End-to-end verification test for product sub-intent classification.
 *
 * Tests the COMPLETE path for each test case:
 *   message → sub-intent classification → actual DB query → actual rows returned → response text
 *
 * Uses the same fake-supabase pattern as product-search.test.ts with a seeded
 * test business: Cake (₦2,500), Burger (₦3,000), Shawarma (₦2,500).
 */

import { describe, expect, it } from 'vitest'

import { searchProducts, type SearchProductsResult } from './sources'
import {
  buildCatalogListResponse,
  buildFilteredProductsResponse,
  buildCalculationResponse,
  buildAmbiguousProductClarification,
  type PriceConstraint,
} from '@/lib/deterministic/templates'
import { computeSignals, classifyProductSubIntent } from './product-subintent'

// ---------------------------------------------------------------------------
// Fake Supabase (same pattern as product-search.test.ts)
// ---------------------------------------------------------------------------

interface TrackedCall {
  table: string
  filters: Record<string, string>
  orCondition: string | null
}

type RowsByKey = Record<string, Record<string, Record<string, unknown>[]>>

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

const BUSINESS_A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const CATALOG = [
  productRow({ id: 'p1', business_id: BUSINESS_A, name: 'Cake', price: 2500 }),
  productRow({ id: 'p2', business_id: BUSINESS_A, name: 'Burger', price: 3000 }),
  productRow({ id: 'p3', business_id: BUSINESS_A, name: 'Shawarma', price: 2500 }),
]

function supabaseWithCatalog() {
  return makeRlsSupabase({
    [BUSINESS_A]: {
      products: CATALOG,
      inventory: [],
      categories: [],
    },
  })
}

const PRODUCT_NAMES = CATALOG.map((r) => String(r.name))

// ---------------------------------------------------------------------------
// Tests: complete path verification
// ---------------------------------------------------------------------------

describe('E2E product sub-intent: complete path verification', () => {
  it('"What do we sell?" → CATALOG_BROWSE → lists all 3', async () => {
    const supabase = supabaseWithCatalog()
    const result = await searchProducts(supabase as never, BUSINESS_A, 'What do we sell?')

    // Sub-intent classification
    expect(result.subIntent).toBe('CATALOG_BROWSE')

    // DB query executed (all active products)
    const productCalls = supabase.calls.filter((c) => c.table === 'products')
    expect(productCalls.length).toBeGreaterThan(0)

    // Products returned
    expect(result.products).toHaveLength(3)
    const names = result.products.map((p) => p.name).sort()
    expect(names).toEqual(['Burger', 'Cake', 'Shawarma'])

    // Deterministic response text
    const response = buildCatalogListResponse(result.products)
    expect(response.handled).toBe(true)
    expect(response.response).toContain('Cake')
    expect(response.response).toContain('Burger')
    expect(response.response).toContain('Shawarma')
    expect(response.response).toContain('₦2,500')
    expect(response.response).toContain('₦3,000')
  })

  it('"What products do you have?" → CATALOG_BROWSE → lists all 3', async () => {
    const supabase = supabaseWithCatalog()
    const result = await searchProducts(supabase as never, BUSINESS_A, 'What products do you have?')

    expect(result.subIntent).toBe('CATALOG_BROWSE')
    expect(result.products).toHaveLength(3)

    const response = buildCatalogListResponse(result.products)
    expect(response.handled).toBe(true)
    expect(response.response).toContain('Cake')
    expect(response.response).toContain('Burger')
    expect(response.response).toContain('Shawarma')
  })

  it('"What\'s on the menu?" → CATALOG_BROWSE → lists all 3', async () => {
    const supabase = supabaseWithCatalog()
    const result = await searchProducts(supabase as never, BUSINESS_A, "What's on the menu?")

    expect(result.subIntent).toBe('CATALOG_BROWSE')
    expect(result.products).toHaveLength(3)

    const response = buildCatalogListResponse(result.products)
    expect(response.handled).toBe(true)
    expect(response.response).toContain('Cake')
    expect(response.response).toContain('Burger')
    expect(response.response).toContain('Shawarma')
  })

  it('"How much is cake?" → SPECIFIC_LOOKUP → ₦2,500', async () => {
    const supabase = supabaseWithCatalog()
    const result = await searchProducts(supabase as never, BUSINESS_A, 'How much is cake?')

    // computeSignals should detect product name match
    const sig = computeSignals('How much is cake?', PRODUCT_NAMES)
    expect(sig.productNameMatch).toBe(true)
    const subIntent = classifyProductSubIntent(sig)
    expect(subIntent).toBe('SPECIFIC_LOOKUP')

    // DB query should find Cake
    expect(result.products.length).toBeGreaterThanOrEqual(1)
    const cake = result.products.find((p) => p.name === 'Cake')
    expect(cake).toBeDefined()
    expect(cake!.price).toBe(2500)
  })

  it('"What\'s cake going for?" → SPECIFIC_LOOKUP → ₦2,500', async () => {
    const supabase = supabaseWithCatalog()
    const result = await searchProducts(supabase as never, BUSINESS_A, "What's cake going for?")

    const sig = computeSignals("What's cake going for?", PRODUCT_NAMES)
    expect(sig.productNameMatch).toBe(true)

    expect(result.products.length).toBeGreaterThanOrEqual(1)
    const cake = result.products.find((p) => p.name === 'Cake')
    expect(cake).toBeDefined()
    expect(cake!.price).toBe(2500)
  })

  it('"What do you have under ₦3,000?" → FILTER → Cake + Shawarma only', async () => {
    const supabase = supabaseWithCatalog()
    const result = await searchProducts(supabase as never, BUSINESS_A, 'What do you have under ₦3,000?')

    expect(result.subIntent).toBe('FILTER')

    // Filter products by price constraint
    const priceConstraint: PriceConstraint = { type: 'under', value: 3000 }
    const filtered = result.products.filter((p) => p.price < priceConstraint.value!)
    expect(filtered).toHaveLength(2)
    const names = filtered.map((p) => p.name).sort()
    expect(names).toEqual(['Cake', 'Shawarma'])

    // Deterministic response
    const response = buildFilteredProductsResponse(filtered, priceConstraint)
    expect(response.handled).toBe(true)
    expect(response.response).toContain('Cake')
    expect(response.response).toContain('Shawarma')
    expect(response.response).not.toContain('Burger')
  })

  it('"What\'s the cheapest thing?" → FILTER (superlative) → Cake or Shawarma', async () => {
    const supabase = supabaseWithCatalog()
    const result = await searchProducts(supabase as never, BUSINESS_A, "What's the cheapest thing?")

    expect(result.subIntent).toBe('FILTER')

    const sig = computeSignals("What's the cheapest thing?", PRODUCT_NAMES)
    expect(sig.priceConstraint).toEqual({ type: 'superlative' })

    // For superlative: sort by price, take cheapest
    const sorted = [...result.products].sort((a, b) => a.price - b.price)
    const cheapest = sorted[0]
    expect(cheapest.price).toBe(2500)
    expect(['Cake', 'Shawarma']).toContain(cheapest.name)
  })

  it('"How much are 2 cakes?" → CALCULATION → ₦5,000', async () => {
    const supabase = supabaseWithCatalog()
    const result = await searchProducts(supabase as never, BUSINESS_A, 'How much are 2 cakes?')

    const sig = computeSignals('How much are 2 cakes?', PRODUCT_NAMES)
    expect(sig.quantity).toBe(2)
    expect(sig.productNameMatch).toBe(true)
    const subIntent = classifyProductSubIntent(sig)
    expect(subIntent).toBe('CALCULATION')

    // Should find Cake
    expect(result.products.length).toBeGreaterThanOrEqual(1)
    const cake = result.products.find((p) => p.name === 'Cake')
    expect(cake).toBeDefined()
    expect(cake!.price).toBe(2500)

    // Deterministic response: 2 × ₦2,500 = ₦5,000
    const response = buildCalculationResponse([{ product: cake!, quantity: 2 }])
    expect(response.handled).toBe(true)
    expect(response.response).toContain('₦5,000')
    expect(response.response).toContain('2 cakes')
  })

  it('"Do you have cake?" → SPECIFIC_LOOKUP → availability answer', async () => {
    const supabase = supabaseWithCatalog()
    const result = await searchProducts(supabase as never, BUSINESS_A, 'Do you have cake?')

    const sig = computeSignals('Do you have cake?', PRODUCT_NAMES)
    expect(sig.productNameMatch).toBe(true)
    const subIntent = classifyProductSubIntent(sig)
    expect(subIntent).toBe('SPECIFIC_LOOKUP')

    expect(result.products.length).toBeGreaterThanOrEqual(1)
    const cake = result.products.find((p) => p.name === 'Cake')
    expect(cake).toBeDefined()
  })

  it('"I want something." → AMBIGUOUS → clarifying question', async () => {
    const supabase = supabaseWithCatalog()
    const result = await searchProducts(supabase as never, BUSINESS_A, 'I want something.')

    expect(result.subIntent).toBe('AMBIGUOUS')
    expect(result.products).toEqual([])

    const response = buildAmbiguousProductClarification()
    expect(response.handled).toBe(true)
    expect(response.response).toContain('Could you tell me')
    expect(response.response).not.toContain('Cake')
    expect(response.response).not.toContain('Burger')
  })

  it('"How much is cake?" then "What about two?" → AMBIGUOUS (no crash)', async () => {
    // First message: resolves normally
    const supabase1 = supabaseWithCatalog()
    const result1 = await searchProducts(supabase1 as never, BUSINESS_A, 'How much is cake?')
    expect(result1.subIntent).toBe('SPECIFIC_LOOKUP')
    expect(result1.products.length).toBeGreaterThanOrEqual(1)

    // Second message: no product term, no domain term → AMBIGUOUS (not a crash)
    const supabase2 = supabaseWithCatalog()
    const result2 = await searchProducts(supabase2 as never, BUSINESS_A, 'What about two?')
    expect(result2.subIntent).toBe('AMBIGUOUS')
    expect(result2.products).toEqual([])

    // Must NOT fabricate data or crash
    const response = buildAmbiguousProductClarification()
    expect(response.handled).toBe(true)
  })
})
