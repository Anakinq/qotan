/**
 * Phase 6 intelligence API route tests.
 *
 * The auth layer and the supabase client are mocked; the intelligence routes
 * run against the in-memory fake (tests/helpers/fake-supabase-intelligence),
 * covering auth/manager gating, validation, and the real route behavior —
 * including derived margins, segmentation and recommendation composition —
 * through the HTTP surface.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const { dbRef, authRole } = vi.hoisted(() => ({
  dbRef: { client: null as unknown as ReturnType<typeof createFakeIntelligenceClient> },
  authRole: { role: 'owner' as string },
}))

vi.mock('@/lib/auth/supabase-server', () => ({
  createAdminSupabaseClient: () => dbRef.client,
  createServerSupabaseClient: () => dbRef.client,
}))

vi.mock('@/lib/auth/route-protection', () => ({
  requireBusinessAccess: async () => ({ userId: 'user-1', userEmail: 'owner@qotan.example', role: authRole.role }),
  requireBusinessManagerAccess: async () =>
    authRole.role === 'owner' || authRole.role === 'admin'
      ? { userId: 'user-1', userEmail: 'owner@qotan.example', role: authRole.role }
      : new Response(JSON.stringify({ error: 'Manager access required' }), { status: 403 }),
  isProtectedContext: (value: unknown) => Boolean(value && typeof value === 'object' && 'userId' in value),
}))

import { GET as variantsGET, POST as variantsPOST } from '@/app/api/products/[id]/variants/route'
import { GET as attributesGET, POST as attributesPOST } from '@/app/api/products/[id]/attributes/route'
import { GET as mediaGET, POST as mediaPOST } from '@/app/api/products/[id]/media/route'
import { GET as relationshipsGET } from '@/app/api/products/[id]/relationships/route'
import { GET as productRecommendationsGET } from '@/app/api/products/[id]/recommendations/route'
import { GET as customerIntelligenceGET } from '@/app/api/customers/[id]/intelligence/route'
import { GET as customerPurchasesGET } from '@/app/api/customers/[id]/purchases/route'
import { GET as customerRecommendationsGET } from '@/app/api/customers/[id]/recommendations/route'
import { GET as productsGET, POST as productsPOST } from '@/app/api/products/route'
import { PATCH as productPATCH } from '@/app/api/products/[id]/route'

import {
  createFakeIntelligenceClient,
  freshIntelligenceDb,
  productRow,
  variantRow,
  customerRow,
  orderRow,
} from '@/tests/helpers/fake-supabase-intelligence'

const BUSINESS = 'b-1'
const BASE = 'https://qotan.example.com/api'

function url(path: string, query: Record<string, string> = {}): string {
  const search = new URLSearchParams({ businessId: BUSINESS, ...query }).toString()
  return `${BASE}${path}?${search}`
}

function params(id: string) {
  return { params: Promise.resolve({ id }) }
}

beforeEach(() => {
  authRole.role = 'owner'
  dbRef.client = createFakeIntelligenceClient(freshIntelligenceDb())
})

function db() {
  return (dbRef.client as unknown as { store: ReturnType<typeof freshIntelligenceDb> }).store
}

describe('GET/POST /api/products/[id]/variants', () => {
  it('lists variants with derived margin and stock status', async () => {
    db().products.push(productRow())
    db().product_variants.push(
      variantRow({ id: 'v-1', price: 4500, cost_price: 2500, inventory: { quantity: 3, low_stock_threshold: 5 } }),
      variantRow({ id: 'v-2', price: null, cost_price: null, inventory: { quantity: 0, low_stock_threshold: 5 } }),
    )

    const response = await variantsGET(new Request(url('/products/p-1/variants')), params('p-1'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.data).toHaveLength(2)

    const first = body.data[0]
    expect(first).toMatchObject({ id: 'v-1', sku: 'JLR-L', effectivePrice: 4500 })
    expect(first.margin).toMatchObject({ grossMarginAmount: 2000, grossMarginPct: 44.44444444444444 })
    expect(first.inventory).toMatchObject({ quantity: 3, status: 'low_stock' })

    const second = body.data[1]
    expect(second.effectivePrice).toBe(3500)
    expect(second.margin).toMatchObject({ grossMarginAmount: null, grossMarginPct: null })
    expect(second.inventory).toMatchObject({ quantity: 0, status: 'out_of_stock' })
  })

  it('returns 404 when the product does not exist', async () => {
    const response = await variantsGET(new Request(url('/products/missing/variants')), params('missing'))
    expect(response.status).toBe(404)
  })

  it('creates a variant as a manager and audits it', async () => {
    db().products.push(productRow())

    const response = await variantsPOST(
      new Request(url('/products/p-1/variants'), { method: 'POST', body: JSON.stringify({ name: 'Large', sku: 'JLR-L', price: 4500, costPrice: 2500 }) }),
      params('p-1'),
    )
    expect(response.status).toBe(201)
    const body = await response.json()
    expect(body.data).toMatchObject({ product_id: 'p-1', sku: 'JLR-L', name: 'Large', price: 4500, cost_price: 2500 })
    expect(db().product_variants).toHaveLength(1)
    expect(db().audit_logs.map((row) => row.action)).toContain('products.variant_created')
  })

  it('blocks staff from creating variants', async () => {
    authRole.role = 'staff'
    db().products.push(productRow())

    const response = await variantsPOST(
      new Request(url('/products/p-1/variants'), { method: 'POST', body: JSON.stringify({ name: 'Large' }) }),
      params('p-1'),
    )
    expect(response.status).toBe(403)
    expect(db().product_variants).toHaveLength(0)
  })

  it('rejects a SKU already used by a product', async () => {
    db().products.push(productRow({ sku: 'JLR-001' }))

    const response = await variantsPOST(
      new Request(url('/products/p-1/variants'), { method: 'POST', body: JSON.stringify({ name: 'Large', sku: 'JLR-001' }) }),
      params('p-1'),
    )
    expect(response.status).toBe(409)
    expect(db().product_variants).toHaveLength(0)
  })

  it('validates the payload', async () => {
    db().products.push(productRow())
    const response = await variantsPOST(
      new Request(url('/products/p-1/variants'), { method: 'POST', body: JSON.stringify({ price: -5 }) }),
      params('p-1'),
    )
    expect(response.status).toBe(400)
  })
})

describe('GET/POST /api/products/[id]/attributes', () => {
  it('lists product-level attributes', async () => {
    db().products.push(productRow())
    db().product_attributes.push(
      { id: 'a-1', business_id: BUSINESS, product_id: 'p-1', variant_id: null, name: 'Spice', value: 'Medium' },
      { id: 'a-2', business_id: BUSINESS, product_id: 'p-1', variant_id: null, name: 'Serves', value: '2' },
    )

    const response = await attributesGET(new Request(url('/products/p-1/attributes')), params('p-1'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.map((row: { name: string }) => row.name)).toEqual(['Serves', 'Spice'])
  })

  it('creates an attribute as a manager', async () => {
    db().products.push(productRow())
    const response = await attributesPOST(
      new Request(url('/products/p-1/attributes'), { method: 'POST', body: JSON.stringify({ name: 'Spice', value: 'Hot' }) }),
      params('p-1'),
    )
    expect(response.status).toBe(201)
    expect(db().product_attributes).toHaveLength(1)
    expect(db().product_attributes[0]).toMatchObject({ product_id: 'p-1', name: 'Spice', value: 'Hot' })
  })

  it('blocks staff and validates payloads', async () => {
    db().products.push(productRow())
    authRole.role = 'staff'
    const forbidden = await attributesPOST(
      new Request(url('/products/p-1/attributes'), { method: 'POST', body: JSON.stringify({ name: 'Spice', value: 'Hot' }) }),
      params('p-1'),
    )
    expect(forbidden.status).toBe(403)

    authRole.role = 'owner'
    const invalid = await attributesPOST(
      new Request(url('/products/p-1/attributes'), { method: 'POST', body: JSON.stringify({ name: '', value: 'x' }) }),
      params('p-1'),
    )
    expect(invalid.status).toBe(400)
    expect(db().product_attributes).toHaveLength(0)
  })
})

describe('GET/POST /api/products/[id]/media', () => {
  it('lists media ordered by position', async () => {
    db().products.push(productRow())
    db().product_media.push(
      { id: 'm-1', business_id: BUSINESS, product_id: 'p-1', variant_id: null, url: 'https://cdn.example.com/2.jpg', media_type: 'image', position: 1, is_primary: false },
      { id: 'm-2', business_id: BUSINESS, product_id: 'p-1', variant_id: null, url: 'https://cdn.example.com/1.jpg', media_type: 'image', position: 0, is_primary: true },
    )

    const response = await mediaGET(new Request(url('/products/p-1/media')), params('p-1'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.map((row: { id: string }) => row.id)).toEqual(['m-2', 'm-1'])
  })

  it('creates media and rejects non-http(s) URLs', async () => {
    db().products.push(productRow())
    const created = await mediaPOST(
      new Request(url('/products/p-1/media'), { method: 'POST', body: JSON.stringify({ url: 'https://cdn.example.com/1.jpg', isPrimary: true }) }),
      params('p-1'),
    )
    expect(created.status).toBe(201)
    expect(db().product_media[0]).toMatchObject({ url: 'https://cdn.example.com/1.jpg', is_primary: true })

    const invalid = await mediaPOST(
      new Request(url('/products/p-1/media'), { method: 'POST', body: JSON.stringify({ url: 'file:///etc/passwd' }) }),
      params('p-1'),
    )
    expect(invalid.status).toBe(400)
    expect(db().product_media).toHaveLength(1)
  })
})

describe('GET /api/products/[id]/relationships', () => {
  it('returns normalized co-occurrence evidence', async () => {
    dbRef.client = createFakeIntelligenceClient(freshIntelligenceDb(), (name) => {
      expect(name).toBe('get_product_relationships')
      return {
        data: { ok: true, data: [{ product_id: 'p-2', product_name: 'Suya', cooccurrences: 3 }] },
        error: null,
      }
    })
    db().products.push(productRow())

    const response = await relationshipsGET(new Request(url('/products/p-1/relationships')), params('p-1'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data).toEqual([{ productId: 'p-2', productName: 'Suya', cooccurrences: 3 }])
  })

  it('returns an empty list when the RPC declines', async () => {
    dbRef.client = createFakeIntelligenceClient(freshIntelligenceDb(), () => ({
      data: { ok: false, error: 'forbidden' },
      error: null,
    }))
    db().products.push(productRow())

    const response = await relationshipsGET(new Request(url('/products/p-1/relationships')), params('p-1'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data).toEqual([])
  })
})

describe('GET /api/products/[id]/recommendations', () => {
  it('builds cross-sell, upsell and alternative recommendations from evidence', async () => {
    dbRef.client = createFakeIntelligenceClient(freshIntelligenceDb(), () => ({
      data: { ok: true, data: [{ product_id: 'p-2', product_name: 'Suya', cooccurrences: 3 }] },
      error: null,
    }))
    db().products.push(
      productRow({ id: 'p-1', name: 'Jollof Rice', price: 3500, category_id: 'cat-1' }),
      productRow({ id: 'p-2', name: 'Suya', price: 1500, category_id: 'cat-1' }),
      productRow({ id: 'p-3', name: 'Pounded Yam', price: 4500, category_id: 'cat-1' }),
    )
    db().product_variants.push(variantRow({ id: 'v-1', name: 'Large', price: 4500 }))

    const response = await productRecommendationsGET(new Request(url('/products/p-1/recommendations')), params('p-1'))
    expect(response.status).toBe(200)
    const body = await response.json()
    const kinds = body.data.map((rec: { kind: string }) => rec.kind)

    expect(kinds).toContain('cross_sell')
    expect(kinds).toContain('upsell')
    expect(kinds).toContain('alternative')

    const crossSell = body.data.find((rec: { kind: string }) => rec.kind === 'cross_sell')
    expect(crossSell).toMatchObject({ productId: 'p-2', reason: expect.stringContaining('3 times') })
    const alternative = body.data.find((rec: { kind: string }) => rec.kind === 'alternative')
    expect(alternative).toMatchObject({ productId: 'p-2', price: 1500 })
    expect(body.data.every((rec: { reason: string }) => rec.reason.length > 0)).toBe(true)
  })

  it('returns an empty list when there is no evidence', async () => {
    dbRef.client = createFakeIntelligenceClient(freshIntelligenceDb(), () => ({
      data: { ok: true, data: [] },
      error: null,
    }))
    db().products.push(productRow({ id: 'p-1', name: 'Jollof Rice', price: 3500, category_id: null }))

    const response = await productRecommendationsGET(new Request(url('/products/p-1/recommendations')), params('p-1'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data).toEqual([])
  })
})

describe('GET /api/customers/[id]/intelligence', () => {
  it('computes metrics and segments from non-cancelled orders', async () => {
    // Dates are relative to now: the segmentation rules are window-based
    // (active = last purchase within 90 days), so fixed calendar dates would
    // silently age out of the "active" window.
    const now = Date.now()
    const daysAgo = (days: number) => new Date(now - days * 86_400_000).toISOString()

    db().customers.push(customerRow())
    db().orders.push(
      orderRow({ id: 'o-1', total: 5000, created_at: daysAgo(20) }),
      orderRow({ id: 'o-2', total: 3000, created_at: daysAgo(5) }),
      orderRow({ id: 'o-3', total: 9999, status: 'cancelled', created_at: daysAgo(1) }),
    )

    const response = await customerIntelligenceGET(new Request(url('/customers/c-1/intelligence')), params('c-1'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.metrics).toMatchObject({ orderCount: 2, totalSpend: 8000, averageOrderValue: 4000 })
    expect(body.data.metrics.preferredProducts[0]).toMatchObject({ productName: 'Jollof Rice', quantity: 2 })
    expect(body.data.segments).toContain('active')
  })

  it('returns 404 for an unknown customer', async () => {
    const response = await customerIntelligenceGET(new Request(url('/customers/missing/intelligence')), params('missing'))
    expect(response.status).toBe(404)
  })
})

describe('GET /api/customers/[id]/purchases', () => {
  it('returns paginated order history', async () => {
    db().customers.push(customerRow())
    for (let i = 1; i <= 30; i += 1) {
      db().orders.push(orderRow({ id: `o-${i}`, order_number: `QTN-ORD-${i}`, created_at: `2026-07-${String(i).padStart(2, '0')}T10:00:00.000Z` }))
    }

    const response = await customerPurchasesGET(new Request(url('/customers/c-1/purchases')), params('c-1'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.total).toBe(30)
    expect(body.data).toHaveLength(25)
    expect(body.data[0]).toHaveProperty('order_number')
    expect(body.data[0].items).toBeInstanceOf(Array)
  })
})

describe('GET /api/customers/[id]/recommendations', () => {
  it('builds frequently-bought and cross-sell recommendations', async () => {
    dbRef.client = createFakeIntelligenceClient(freshIntelligenceDb(), () => ({
      data: { ok: true, data: [{ product_id: 'p-2', product_name: 'Suya', cooccurrences: 2 }] },
      error: null,
    }))
    db().customers.push(customerRow())
    db().orders.push(
      orderRow({
        id: 'o-1',
        total: 3500,
        items: [{ product_id: 'p-1', product_name: 'Jollof Rice', quantity: 2 }],
      }),
      orderRow({
        id: 'o-2',
        total: 3500,
        items: [{ product_id: 'p-1', product_name: 'Jollof Rice', quantity: 1 }],
      }),
    )
    db().products.push(
      productRow({ id: 'p-1', name: 'Jollof Rice', price: 3500 }),
      productRow({ id: 'p-2', name: 'Suya', price: 1500 }),
    )

    const response = await customerRecommendationsGET(new Request(url('/customers/c-1/recommendations')), params('c-1'))
    expect(response.status).toBe(200)
    const body = await response.json()
    const kinds = body.data.map((rec: { kind: string }) => rec.kind)
    expect(kinds).toContain('frequently_bought')
    expect(kinds).toContain('cross_sell')
    const frequent = body.data.find((rec: { kind: string }) => rec.kind === 'frequently_bought')
    expect(frequent).toMatchObject({ productName: 'Jollof Rice', evidence: { timesPurchased: 3 } })
  })

  it('returns an empty list for a customer with no counted orders', async () => {
    db().customers.push(customerRow())
    db().orders.push(orderRow({ id: 'o-1', status: 'cancelled', items: [{ product_id: 'p-1', product_name: 'Jollof Rice', quantity: 1 }] }))

    const response = await customerRecommendationsGET(new Request(url('/customers/c-1/recommendations')), params('c-1'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data).toEqual([])
  })
})

describe('costPrice on /api/products', () => {
  it('creates a product with cost_price as a manager', async () => {
    const response = await productsPOST(
      new Request(url('/products'), {
        method: 'POST',
        body: JSON.stringify({ name: 'Jollof Rice', price: 3500, costPrice: 2000 }),
      }),
    )
    expect(response.status).toBe(201)
    expect(db().products[0]).toMatchObject({ name: 'Jollof Rice', price: 3500, cost_price: 2000 })
  })

  it('blocks staff from setting cost_price on create', async () => {
    authRole.role = 'staff'
    const response = await productsPOST(
      new Request(url('/products'), {
        method: 'POST',
        body: JSON.stringify({ name: 'Jollof Rice', price: 3500, costPrice: 2000 }),
      }),
    )
    expect(response.status).toBe(403)
    expect(db().products).toHaveLength(0)
  })

  it('allows staff to create products without cost_price', async () => {
    authRole.role = 'staff'
    const response = await productsPOST(
      new Request(url('/products'), {
        method: 'POST',
        body: JSON.stringify({ name: 'Jollof Rice', price: 3500 }),
      }),
    )
    expect(response.status).toBe(201)
    expect(db().products[0].cost_price).toBeNull()
  })

  it('updates cost_price on PATCH as a manager and blocks staff', async () => {
    db().products.push(productRow({ id: 'p-1', cost_price: 2000 }))

    authRole.role = 'staff'
    const staff = await productPATCH(
      new Request(url('/products/p-1'), { method: 'PATCH', body: JSON.stringify({ costPrice: 2200 }) }),
      params('p-1'),
    )
    expect(staff.status).toBe(403)

    authRole.role = 'owner'
    const ok = await productPATCH(
      new Request(url('/products/p-1'), { method: 'PATCH', body: JSON.stringify({ costPrice: 2200 }) }),
      params('p-1'),
    )
    expect(ok.status).toBe(200)
    expect(db().products[0].cost_price).toBe(2200)
  })
})

describe('shared guards', () => {
  it('requires businessId', async () => {
    const response = await variantsGET(new Request(`${BASE}/products/p-1/variants`), params('p-1'))
    expect(response.status).toBe(400)
  })

  it('returns product lists without cost_price for members', async () => {
    db().products.push(productRow({ cost_price: 2000 }))
    const response = await productsGET(new Request(url('/products')))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data[0]).not.toHaveProperty('cost_price')
  })
})
