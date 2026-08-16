/**
 * AI-facing recommendation sources (Phase 6).
 *
 * This composes the deterministic lib/sales engines for the customer-agent
 * retrieval layer. Design constraints:
 *
 *  - Every read runs on the caller's RLS-enforced client; a denied read is
 *    treated as "no evidence" (empty), never as an error.
 *  - Only customer-safe fields leave this module: product names, prices,
 *    currencies, reasons. Internal ids are stripped, and cost/margin NEVER
 *    appear anywhere in the AI context.
 *  - With no evidence the result is empty — recommendations are never
 *    fabricated for the model to embellish.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { computeCustomerIntelligence, type OrderInput } from '@/lib/customers/intelligence'
import { segmentCustomer } from '@/lib/customers/segmentation'
import { normalizeCoOccurrences } from '@/lib/sales/relationships'
import {
  buildCustomerRecommendations,
  buildProductRecommendations,
  type Recommendation,
} from '@/lib/sales/recommendations'

import type { SearchProductsResult } from './sources'
import type { RetrievedCustomerIntelligence, RetrievedRecommendation } from './types'

type Supabase = SupabaseClient

export interface RecommendationSourceData {
  recommendations: RetrievedRecommendation[]
  customerIntelligence: RetrievedCustomerIntelligence | null
}

interface CatalogEntry {
  id: string
  name: string
  price: number
  categoryId: string | null
}

interface VariantEntry {
  id: string
  sku: string | null
  name: string | null
  price: number | null
  options: Record<string, string>
  status: string
}

function toRetrievedRecommendation(rec: Recommendation): RetrievedRecommendation {
  return {
    productName: rec.productName,
    price: rec.price,
    currency: rec.currency,
    kind: rec.kind,
    reason: rec.reason,
  }
}

async function fetchCatalogSafe(supabase: Supabase, businessId: string): Promise<CatalogEntry[]> {
  const { data, error } = await supabase
    .from('products')
    .select('id, name, price, category_id, status, availability')
    .eq('business_id', businessId)
    .eq('status', 'active')
    .eq('availability', 'available')

  if (error) return []
  return ((data ?? []) as Array<Record<string, unknown>>)
    .filter((row) => typeof row.id === 'string')
    .map((row) => ({
      id: row.id as string,
      name: String(row.name ?? ''),
      price: Number(row.price ?? 0),
      categoryId: typeof row.category_id === 'string' ? row.category_id : null,
    }))
}

async function fetchVariantsSafe(supabase: Supabase, businessId: string, productId: string): Promise<VariantEntry[]> {
  const { data, error } = await supabase
    .from('product_variants')
    .select('id, sku, name, price, options, status')
    .eq('business_id', businessId)
    .eq('product_id', productId)

  if (error) return []
  return ((data ?? []) as Array<Record<string, unknown>>)
    .filter((row) => typeof row.id === 'string')
    .map((row) => ({
      id: row.id as string,
      sku: typeof row.sku === 'string' ? row.sku : null,
      name: typeof row.name === 'string' ? row.name : null,
      price: row.price === null || row.price === undefined ? null : Number(row.price),
      options:
        row.options && typeof row.options === 'object' && !Array.isArray(row.options)
          ? (row.options as Record<string, string>)
          : {},
      status: String(row.status ?? 'active'),
    }))
}

async function fetchCoOccurrencesSafe(
  supabase: Supabase,
  businessId: string,
  productId: string,
): Promise<ReturnType<typeof normalizeCoOccurrences>> {
  const { data, error } = await supabase.rpc('get_product_relationships', {
    p_business_id: businessId,
    p_product_id: productId,
    p_limit: 10,
  })

  if (error) return []
  const result = (data ?? null) as { ok?: boolean; data?: unknown } | null
  if (!result || result.ok !== true) return []
  return normalizeCoOccurrences(result.data as Array<Record<string, unknown>>)
}

async function fetchCustomerMetricsSafe(
  supabase: Supabase,
  businessId: string,
  customerId: string,
): Promise<ReturnType<typeof computeCustomerIntelligence> | null> {
  const { data, error } = await supabase
    .from('orders')
    .select('id, status, total, currency, created_at, items:order_items(product_id, product_name, quantity)')
    .eq('business_id', businessId)
    .eq('customer_id', customerId)
    .limit(200)

  if (error) return null
  const orders = (data ?? []) as unknown[]
  if (!Array.isArray(orders) || orders.length === 0) return null

  const normalized: OrderInput[] = orders.map((order) => {
    const row = order as Record<string, unknown>
    const rawItems = Array.isArray(row.items) ? (row.items as Array<Record<string, unknown>>) : []
    return {
      id: String(row.id ?? ''),
      status: String(row.status ?? ''),
      total: Number(row.total ?? 0),
      currency: String(row.currency ?? 'NGN'),
      created_at: String(row.created_at ?? ''),
      items: rawItems.map((item) => ({
        product_id: typeof item.product_id === 'string' ? item.product_id : null,
        product_name: String(item.product_name ?? ''),
        quantity: Number(item.quantity ?? 0),
      })),
    }
  })

  return computeCustomerIntelligence(customerId, normalized)
}

function toRetrievedCustomerIntelligence(
  metrics: ReturnType<typeof computeCustomerIntelligence>,
): RetrievedCustomerIntelligence {
  const segments = segmentCustomer(metrics)
  return {
    orderCount: metrics.orderCount,
    totalSpend: metrics.totalSpend,
    averageOrderValue: metrics.averageOrderValue,
    firstPurchaseAt: metrics.firstPurchaseAt,
    lastPurchaseAt: metrics.lastPurchaseAt,
    daysSinceLastPurchase: metrics.daysSinceLastPurchase,
    preferredProducts: metrics.preferredProducts
      .slice(0, 5)
      .map((product) => ({ productName: product.productName, quantity: product.quantity })),
    segments: segments.segments,
  }
}

export async function getRecommendationSourceData(input: {
  supabase: Supabase
  businessId: string
  productSearch: SearchProductsResult
  customerId?: string | null
  customerName?: string | null
}): Promise<RecommendationSourceData> {
  const { supabase, businessId, productSearch, customerId, customerName } = input
  const target = productSearch.products[0]
  if (!target) return { recommendations: [], customerIntelligence: null }

  const [catalog, variants, targetCoOccurrences] = await Promise.all([
    fetchCatalogSafe(supabase, businessId),
    fetchVariantsSafe(supabase, businessId, target.id),
    fetchCoOccurrencesSafe(supabase, businessId, target.id),
  ])

  const targetCategoryId = catalog.find((entry) => entry.id === target.id)?.categoryId ?? null
  const targetCandidate = {
    id: target.id,
    name: target.name,
    price: target.price,
    categoryId: targetCategoryId,
    status: 'active',
    availability: 'available',
  }

  const productRecommendations = buildProductRecommendations({
    target: targetCandidate,
    variants: variants.map((variant) => ({ ...variant, name: variant.name ?? '' })),
    catalog,
    coOccurrences: targetCoOccurrences,
    currency: target.currency,
    limit: 6,
  })

  let customerIntelligence: RetrievedCustomerIntelligence | null = null
  const customerRecommendations: Recommendation[] = []

  if (customerId) {
    const metrics = await fetchCustomerMetricsSafe(supabase, businessId, customerId)
    if (metrics) {
      customerIntelligence = toRetrievedCustomerIntelligence(metrics)
      const topPurchasedId = metrics.preferredProducts[0]?.productId ?? null
      const customerCoOccurrences =
        topPurchasedId && topPurchasedId !== target.id
          ? await fetchCoOccurrencesSafe(supabase, businessId, topPurchasedId)
          : topPurchasedId === target.id
            ? targetCoOccurrences
            : []
      customerRecommendations.push(
        ...buildCustomerRecommendations({
          customerName: customerName ?? 'this customer',
          metrics: { preferredProducts: metrics.preferredProducts },
          catalog,
          coOccurrences: customerCoOccurrences,
          currency: target.currency,
          limit: 4,
        }),
      )
    }
  }

  const recommendations = [...customerRecommendations, ...productRecommendations]
    .slice(0, 8)
    .map(toRetrievedRecommendation)

  return { recommendations, customerIntelligence }
}
