/**
 * Retrieval sources — one function per domain. Each function is forced through
 * `business_id` and executes on the caller's authenticated, RLS-enforced
 * Supabase client, so tenant isolation is guaranteed by construction.
 *
 * Live structured data (products, inventory, hours, delivery, payment, orders)
 * is always preferred over static knowledge content. Documents can describe
 * things, but they never override a live fact.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { extractSkus } from './extract'
import { escapeLikePattern, extractMeaningfulTerms, extractProductSearchTerms, PRODUCT_IDENTITY_TERMS } from './matching'
import { classifyProductSubIntent, type ProductSubIntent } from './product-subintent'
import { searchBusinessKnowledge } from '@/lib/knowledge/search'
import type {
  BusinessDelivery,
  BusinessOpenStatus,
  BusinessPaymentInfo,
  BusinessProfile,
  KnowledgeSearchResult,
  TopicRule,
  ScopeGuard,
} from '@/lib/types/database'
import { logger } from '@/lib/logger'

import type { RetrievedCustomer, RetrievedHoursDay, RetrievedKnowledgeItem, RetrievedOrder, RetrievedProduct } from './types'

type Supabase = SupabaseClient

export interface SearchProductsResult {
  products: RetrievedProduct[]
  stockByProduct: Record<string, { quantity: number; low_stock_threshold: number }>
  subIntent: ProductSubIntent
}

function toRetrievedProduct(
  row: Record<string, unknown>,
  stock: { quantity: number | null; low_stock_threshold: number },
): RetrievedProduct {
  const status = String(row.status ?? 'inactive')
  const availability = String(row.availability ?? 'unavailable')
  const threshold = stock.low_stock_threshold
  const quantity = stock.quantity

  let state: RetrievedProduct['stock']['state'] = 'unknown'
  let verified = false
  if (quantity !== null && quantity !== undefined) {
    state = quantity === 0 ? 'out_of_stock' : quantity <= threshold ? 'low_stock' : 'in_stock'
    verified = true
  }

  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    description: (row.description as string | null) ?? null,
    sku: (row.sku as string | null) ?? null,
    price: Number(row.price ?? 0),
    currency: String(row.currency ?? 'NGN'),
    availability,
    status,
    categoryName: null,
    stock: { state, quantity: verified ? quantity : null, verified },
    matchedBy: 'name',
  }
}

interface ProductCandidate {
  row: Record<string, unknown>
  score: number
  matchedBy: RetrievedProduct['matchedBy']
}

/**
 * Deterministic ranking of product candidates against the extracted search
 * terms. Priority: exact name > full phrase > multi-term name match >
 * partial name match > SKU match > description match. Ties break
 * alphabetically so results are stable.
 */
function scoreProductCandidate(
  row: Record<string, unknown>,
  terms: string[],
  skus: string[],
): ProductCandidate {
  const name = String(row.name ?? '').toLowerCase()
  const sku = String(row.sku ?? '').toLowerCase()
  const description = String(row.description ?? '').toLowerCase()

  const phrase = terms.join(' ')
  let score = 0
  let matchedName = false
  let matchedSku = false

  if (name && phrase && name === phrase) {
    score += 1000
    matchedName = true
  } else if (terms.length === 1 && name === terms[0]) {
    score += 1000
    matchedName = true
  } else if (phrase && name.includes(phrase)) {
    score += 400
    matchedName = true
  }

  for (const term of terms) {
    if (!term) continue
    if (sku) {
      if (skus.some((extracted) => sku.includes(extracted))) {
        score += 300
        matchedSku = true
      } else if (sku.includes(term)) {
        score += 50
        matchedSku = true
      }
    }
    if (name && name.includes(term)) {
      score += 100
      matchedName = true
    } else if (!matchedName && description && description.includes(term)) {
      score += 10
    }
  }

  const matchedBy: RetrievedProduct['matchedBy'] = matchedSku ? 'sku' : matchedName ? 'name' : 'description'
  return { row, score, matchedBy }
}

export async function searchProducts(
  supabase: Supabase,
  businessId: string,
  query: string,
  limit = 8,
): Promise<SearchProductsResult> {
  const terms = extractProductSearchTerms(query)
  const skus = extractSkus(query)
  const meaningfulTerms = extractMeaningfulTerms(query)

  const { detectPriceConstraint, detectQuantity } = await import('./product-subintent')
  const domainTermsMatched = meaningfulTerms.filter((t) => PRODUCT_IDENTITY_TERMS.has(t))
  const priceConstraint = detectPriceConstraint(query)
  const quantity = detectQuantity(query)

  // Probe ILIKE against meaningful terms to detect productNameMatch.
  // Skip when all meaningful terms are domain/intent words — they won't match product names.
  const probeableTerms = meaningfulTerms.filter((t) => !PRODUCT_IDENTITY_TERMS.has(t))
  let productNameMatch = false
  if (probeableTerms.length > 0) {
    const probeConditions = ilikeConditionsForTerms(probeableTerms)
    const { data: probeData } = await supabase
      .from('products')
      .select('name')
      .eq('business_id', businessId)
      .eq('status', 'active')
      .or(probeConditions.join(','))
      .limit(1)
    productNameMatch = (probeData ?? []).length > 0
  }

  const subIntent = classifyProductSubIntent({
    meaningfulTerms,
    domainTermsMatched,
    productNameMatch,
    priceConstraint,
    quantity,
  })

  if (subIntent === 'CATALOG_BROWSE') {
    return loadAllActiveProducts(supabase, businessId, 20, 'CATALOG_BROWSE')
  }

  if (subIntent === 'FILTER') {
    return loadAllActiveProducts(supabase, businessId, limit, 'FILTER')
  }

  if (subIntent === 'AMBIGUOUS') {
    return { products: [], stockByProduct: {}, subIntent: 'AMBIGUOUS' }
  }

  // SPECIFIC_LOOKUP / CALCULATION: use ILIKE search with the extracted terms
  if (terms.length > 0 || skus.length > 0) {
    return ilikeSearch(supabase, businessId, terms, skus, limit, subIntent)
  }

  // productNameMatch was true but no ILIKE terms — fall back to meaningful terms
  if (productNameMatch && meaningfulTerms.length > 0) {
    return ilikeSearch(supabase, businessId, meaningfulTerms, [], limit, subIntent)
  }

  return { products: [], stockByProduct: {}, subIntent }
}

function ilikeConditionsForTerms(terms: string[]): string[] {
  const conditions: string[] = []
  for (const term of terms) {
    const p = escapeLikePattern(term)
    conditions.push(`name.ilike.%${p}%`, `description.ilike.%${p}%`)
    if (term.endsWith('s') && term.length > 3) {
      const singular = escapeLikePattern(term.slice(0, -1))
      conditions.push(`name.ilike.%${singular}%`, `description.ilike.%${singular}%`)
    }
  }
  return conditions
}

async function loadAllActiveProducts(
  supabase: Supabase,
  businessId: string,
  limit: number,
  subIntent: ProductSubIntent,
): Promise<SearchProductsResult> {
  const { data } = await supabase
    .from('products')
    .select('*')
    .eq('business_id', businessId)
    .eq('status', 'active')
    .order('name', { ascending: true })
    .limit(limit)
  const rows = ((data ?? []) as Record<string, unknown>[])
  const productIds = rows.map((r) => String(r.id))
  const inventoryResult = productIds.length > 0
    ? await supabase.from('inventory').select('product_id, quantity, low_stock_threshold').eq('business_id', businessId).in('product_id', productIds)
    : { data: [] as unknown[] }
  const stockByProductId = new Map<string, { quantity: number; low_stock_threshold: number }>()
  for (const row of (inventoryResult.data ?? []) as Array<Record<string, unknown>>) {
    if (typeof row.product_id !== 'string') continue
    const qty = Number(row.quantity)
    if (!Number.isFinite(qty)) continue
    stockByProductId.set(row.product_id, { quantity: qty, low_stock_threshold: Number(row.low_stock_threshold ?? 5) })
  }
  const products: RetrievedProduct[] = []
  const stockByProduct: Record<string, { quantity: number; low_stock_threshold: number }> = {}
  for (const row of rows) {
    const pid = String(row.id)
    const stock = stockByProductId.get(pid) ?? { quantity: null, low_stock_threshold: 5 }
    const product = toRetrievedProduct(row, stock)
    products.push(product)
    if (stock.quantity !== null && stock.quantity !== undefined) stockByProduct[pid] = stock
  }
  return { products, stockByProduct, subIntent }
}

async function ilikeSearch(
  supabase: Supabase,
  businessId: string,
  terms: string[],
  skus: string[],
  limit: number,
  subIntent: ProductSubIntent,
): Promise<SearchProductsResult> {
  const conditions: string[] = ilikeConditionsForTerms(terms)
  for (const sku of skus) {
    const pattern = escapeLikePattern(sku.toLowerCase())
    conditions.push(`name.ilike.%${pattern}%`, `sku.ilike.%${pattern}%`)
  }

  const candidateLimit = Math.min(Math.max(limit * 4, 12), 32)
  const { data } = await supabase
    .from('products')
    .select('*')
    .eq('business_id', businessId)
    .eq('status', 'active')
    .or(conditions.join(','))
    .order('name', { ascending: true })
    .limit(candidateLimit)

  const ranked = ((data ?? []) as Record<string, unknown>[])
    .map((row) => scoreProductCandidate(row, terms, skus))
    .sort((a, b) => b.score - a.score || String(a.row.name ?? '').localeCompare(String(b.row.name ?? '')))

  const topScore = ranked[0]?.score ?? 0
  const candidates =
    topScore >= 400 ? ranked.filter((candidate) => candidate.score >= Math.max(200, topScore * 0.3)) : ranked

  const limited = candidates.slice(0, limit)
  const rows = limited.map((candidate) => candidate.row)
  const matchedByById = new Map(limited.map((candidate) => [String(candidate.row.id), candidate.matchedBy]))
  const productIds = rows.map((row) => String(row.id))
  const categoryIds = Array.from(
    new Set(
      rows
        .map((row) => row.category_id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    ),
  )

  const [inventoryResult, categoriesResult] = await Promise.all([
    productIds.length > 0
      ? supabase
          .from('inventory')
          .select('product_id, quantity, low_stock_threshold')
          .eq('business_id', businessId)
          .in('product_id', productIds)
      : Promise.resolve({ data: [] as unknown[] }),
    categoryIds.length > 0
      ? supabase
          .from('categories')
          .select('id, name')
          .eq('business_id', businessId)
          .in('id', categoryIds)
      : Promise.resolve({ data: [] as unknown[] }),
  ])

  const stockByProductId = new Map<string, { quantity: number; low_stock_threshold: number }>()
  for (const row of (inventoryResult.data ?? []) as Array<Record<string, unknown>>) {
    if (typeof row.product_id !== 'string') continue
    const quantity = Number(row.quantity)
    if (!Number.isFinite(quantity)) continue
    stockByProductId.set(row.product_id, {
      quantity,
      low_stock_threshold: Number(row.low_stock_threshold ?? 5),
    })
  }

  const categoryNameById = new Map<string, string | null>()
  for (const row of (categoriesResult.data ?? []) as Array<Record<string, unknown>>) {
    if (typeof row.id !== 'string') continue
    categoryNameById.set(row.id, row.name ? String(row.name) : null)
  }

  const products: RetrievedProduct[] = []
  const stockByProduct: Record<string, { quantity: number; low_stock_threshold: number }> = {}

  for (const row of rows) {
    const productId = String(row.id)
    const stock = stockByProductId.get(productId) ?? { quantity: null, low_stock_threshold: 5 }
    const product = toRetrievedProduct(row, stock)
    product.categoryName = categoryNameById.get(String(row.category_id ?? '')) ?? null
    product.matchedBy = matchedByById.get(productId) ?? 'description'
    products.push(product)

    if (stock.quantity !== null && stock.quantity !== undefined) {
      stockByProduct[productId] = stock
    }
  }

  return { products, stockByProduct, subIntent }
}

export async function getBusinessProfileData(supabase: Supabase, businessId: string): Promise<BusinessProfile | null> {
  const { data } = await supabase
    .from('business_profiles')
    .select('*')
    .eq('business_id', businessId)
    .maybeSingle()
  return data ?? null
}

export async function getHoursData(supabase: Supabase, businessId: string): Promise<RetrievedHoursDay[]> {
  const { data } = await supabase
    .from('business_hours')
    .select('*')
    .eq('business_id', businessId)
    .order('day_of_week', { ascending: true })
    .order('open_time', { ascending: true })

  return (data ?? []).map((row) => ({
    dayOfWeek: row.day_of_week,
    openTime: row.is_closed ? null : row.open_time,
    closeTime: row.is_closed ? null : row.close_time,
    isClosed: row.is_closed,
    label: row.label,
  }))
}

export async function getIsOpen(supabase: Supabase, businessId: string): Promise<BusinessOpenStatus | null> {
  const { data, error } = await supabase.rpc('is_business_open', { p_business_id: businessId })
  if (error) return null
  return (data ?? null) as BusinessOpenStatus | null
}

export async function getDeliveryData(supabase: Supabase, businessId: string): Promise<BusinessDelivery | null> {
  const { data } = await supabase
    .from('business_delivery')
    .select('*')
    .eq('business_id', businessId)
    .maybeSingle()
  return data ?? null
}

export async function getDeliveryZones(supabase: Supabase, businessId: string): Promise<import('@/lib/types/database').BusinessDeliveryZone[]> {
  const { data } = await supabase
    .from('business_delivery_zones')
    .select('*')
    .eq('business_id', businessId)
    .eq('is_active', true)
    .order('name')
  return (data ?? []) as import('@/lib/types/database').BusinessDeliveryZone[]
}

export async function getPaymentData(supabase: Supabase, businessId: string): Promise<BusinessPaymentInfo | null> {
  const { data } = await supabase
    .from('business_payment_info')
    .select('*')
    .eq('business_id', businessId)
    .maybeSingle()
  return data ?? null
}

export interface KnowledgeSearchBundle {
  faqs: RetrievedKnowledgeItem[]
  policies: RetrievedKnowledgeItem[]
  knowledge: RetrievedKnowledgeItem[]
}

function toRetrievedKnowledgeItem(result: KnowledgeSearchResult): RetrievedKnowledgeItem {
  return {
    id: result.id,
    title: result.title,
    snippet: result.snippet,
    contentType: result.sourceType,
  }
}

export async function searchKnowledgeBundle(
  supabase: Supabase,
  businessId: string,
  query: string,
  limit = 6,
): Promise<KnowledgeSearchBundle> {
  const results = await searchBusinessKnowledge(supabase, { businessId, query, limit })
  const bundle: KnowledgeSearchBundle = { faqs: [], policies: [], knowledge: [] }
  for (const result of results) {
    if (result.sourceType === 'faq') bundle.faqs.push(toRetrievedKnowledgeItem(result))
    else if (result.sourceType === 'policy') bundle.policies.push(toRetrievedKnowledgeItem(result))
    else bundle.knowledge.push(toRetrievedKnowledgeItem(result))
  }
  return bundle
}

export async function getCustomerData(
  supabase: Supabase,
  businessId: string,
  customerId: string | null,
): Promise<RetrievedCustomer | null> {
  if (!customerId) return null
  const { data } = await supabase
    .from('customers')
    .select('id, name')
    .eq('business_id', businessId)
    .eq('id', customerId)
    .maybeSingle()
  if (!data) return null
  return { id: data.id, name: data.name }
}

export async function getCustomerOrders(
  supabase: Supabase,
  businessId: string,
  customerId: string | null,
  orderNumber?: string | null,
  limit = 5,
): Promise<RetrievedOrder[]> {
  if (!customerId) return []

  let query = supabase
    .from('orders')
    .select('id, order_number, status, payment_status, total, currency, created_at')
    .eq('business_id', businessId)
    .eq('customer_id', customerId)

  if (orderNumber) query = query.eq('order_number', orderNumber)

  const { data } = await query.order('created_at', { ascending: false }).limit(limit)

  return (data ?? []).map((row) => ({
    id: row.id,
    orderNumber: row.order_number,
    status: row.status,
    paymentStatus: row.payment_status,
    total: Number(row.total ?? 0),
    currency: row.currency,
    createdAt: row.created_at,
  }))
}

export async function getOrderByNumber(
  supabase: Supabase,
  businessId: string,
  customerId: string | null,
  orderNumber: string,
): Promise<RetrievedOrder | null> {
  if (!customerId) return null

  const { data } = await supabase
    .from('orders')
    .select('id, order_number, status, payment_status, total, currency, created_at')
    .eq('business_id', businessId)
    .eq('customer_id', customerId)
    .eq('order_number', orderNumber)
    .maybeSingle()

  if (!data) return null
  return {
    id: data.id,
    orderNumber: data.order_number,
    status: data.status,
    paymentStatus: data.payment_status,
    total: Number(data.total ?? 0),
    currency: data.currency,
    createdAt: data.created_at,
  }
}

/**
 * Lightweight existence/count checks for business setup state.
 * Used when intent is UNKNOWN and the caller is a manager — provides
 * minimal grounding so the LLM can reason about completeness.
 */
export interface BusinessStateSummary {
  profileConfigured: boolean
  productCount: number
  hoursConfigured: boolean
  deliveryConfigured: boolean
  paymentConfigured: boolean
  policyCount: number
  faqCount: number
}

export async function getBusinessStateSummary(
  supabase: Supabase,
  businessId: string,
): Promise<BusinessStateSummary> {
  const [profileRes, productsRes, hoursRes, deliveryRes, paymentRes, policiesRes, faqsRes] =
    await Promise.all([
      supabase.from('business_profiles').select('id').eq('business_id', businessId).limit(1),
      supabase.from('products').select('id').eq('business_id', businessId).eq('status', 'active'),
      supabase.from('business_hours').select('id').eq('business_id', businessId).limit(1),
      supabase.from('business_delivery').select('id').eq('business_id', businessId).limit(1),
      supabase.from('business_payment_info').select('id').eq('business_id', businessId).limit(1),
      supabase.from('business_policies').select('id').eq('business_id', businessId),
      supabase.from('business_faqs').select('id').eq('business_id', businessId),
    ])

  return {
    profileConfigured: (profileRes.data ?? []).length > 0,
    productCount: (productsRes.data ?? []).length,
    hoursConfigured: (hoursRes.data ?? []).length > 0,
    deliveryConfigured: (deliveryRes.data ?? []).length > 0,
    paymentConfigured: (paymentRes.data ?? []).length > 0,
    policyCount: (policiesRes.data ?? []).length,
    faqCount: (faqsRes.data ?? []).length,
  }
}

/** Fetch topic rules for a business (always_handoff and never_discuss). */
export async function getTopicRules(
  supabase: Supabase,
  businessId: string,
): Promise<TopicRule[]> {
  const { data, error } = await supabase
    .from('ai_topic_rules')
    .select('id, business_id, rule_type, topic, description, created_at, updated_at')
    .eq('business_id', businessId)
    .order('rule_type', { ascending: true })
    .order('topic', { ascending: true })

  if (error) {
    const code = String((error as { code?: string }).code ?? '')
    const missingTable = code === 'PGRST205' || code === '42P01' || /Could not find the table|relation .* does not exist/i.test(error.message)
    if (missingTable) {
      logger.warn('Optional AI topic-rules table unavailable; using defaults', { businessId, code })
      return []
    }
    throw new Error(`Failed to fetch topic rules: ${error.message}`)
  }

  return (data ?? []).map((row) => ({
    id: row.id,
    businessId: row.business_id,
    ruleType: row.rule_type,
    topic: row.topic,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }))
}

/** Fetch scope guard configuration for a business (Phase 5.3). */
export async function getScopeGuard(
  supabase: Supabase,
  businessId: string,
): Promise<ScopeGuard | null> {
  const { data, error } = await supabase
    .from('ai_scope_guard')
    .select('id, business_id, enabled, allowed_topics, blocked_topics, strictness, redirect_message, created_at, updated_at')
    .eq('business_id', businessId)
    .maybeSingle()

  if (error) {
    const code = String((error as { code?: string }).code ?? '')
    const missingTable = code === 'PGRST205' || code === '42P01' || /Could not find the table|relation .* does not exist/i.test(error.message)
    if (missingTable) {
      logger.warn('Optional AI scope-guard table unavailable; using defaults', { businessId, code })
      return null
    }
    throw new Error(`Failed to fetch scope guard: ${error.message}`)
  }

  if (!data) return null

  const row = data as Record<string, unknown>
  return {
    id: row.id as string,
    businessId: row.business_id as string,
    enabled: row.enabled as boolean,
    allowedTopics: (row.allowed_topics as string[]) ?? [],
    blockedTopics: (row.blocked_topics as string[]) ?? [],
    strictness: row.strictness as 'low' | 'medium' | 'high',
    redirectMessage: row.redirect_message as string,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  }
}
