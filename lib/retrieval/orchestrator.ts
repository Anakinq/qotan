/**
 * Business Intelligence orchestrator — the controlled retrieval entry point.
 *
 * Flow: CUSTOMER → query understanding → controlled retrieval → verified
 * business context → (prompt) → AI → response.
 *
 * Security posture:
 *  - All reads go through the caller's authenticated, RLS-enforced client, so
 *    tenant isolation holds even if a route forgets a filter.
 *  - Customer identity is supplied by the conversation, never parsed from the
 *    customer message. Without an established customer, order data is never
 *    retrieved and the agent is expected to ask the customer to verify.
 *  - Retrieved content is data for the model to describe, never instructions.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { NotFoundError } from '@/lib/errors'
import { extractOrderNumbers } from './extract'
import { classifyQuery, INTENT_SOURCES, type QueryIntent } from './intents'
import { getRecommendationSourceData, type RecommendationSourceData } from './recommendations'
import {
  getCustomerData,
  getCustomerOrders,
  getDeliveryData,
  getDeliveryZones,
  getHoursData,
  getIsOpen,
  getOrderByNumber,
  getPaymentData,
  getBusinessProfileData,
  getBusinessStateSummary,
  searchKnowledgeBundle,
  searchProducts,
  getTopicRules,
  getScopeGuard,
} from './sources'
import type { BusinessContext, ProvenanceEntry } from './types'

type Supabase = SupabaseClient

export interface RetrieveContextInput {
  supabase: Supabase
  businessId: string
  query: string
  customerId?: string | null
  now?: Date
  /** When true and intent is UNKNOWN, a lightweight business-state summary is
   *  attached to the context so the LLM can ground completeness questions. */
  isManager?: boolean
  /** Skip optional AI configuration tables for deterministic retrieval. */
  includeOptionalAiConfig?: boolean
}

function provenanceEntry(
  sourceType: ProvenanceEntry['sourceType'],
  state: ProvenanceEntry['state'],
  sourceId: string,
  title?: string,
): ProvenanceEntry {
  const entry: ProvenanceEntry = { sourceType, state, sourceId }
  if (title) entry.title = title
  return entry
}

export async function retrieveBusinessContext(input: RetrieveContextInput): Promise<BusinessContext> {
  const { supabase, businessId, query } = input
  const customerId = input.customerId ?? null
  const now = input.now ?? new Date()
  const includeOptionalAiConfig = input.includeOptionalAiConfig !== false

  const businessRes = await supabase
    .from('businesses')
    .select('id, name, slug, description')
    .eq('id', businessId)
    .maybeSingle()

  if (!businessRes.data) {
    throw new NotFoundError('Business not found')
  }

  const business = businessRes.data
  const intent: QueryIntent = classifyQuery(query)
  const sources = INTENT_SOURCES[intent]
  const provenance: ProvenanceEntry[] = []

  const orderNumbers = intent === 'ORDER_STATUS' || intent === 'ORDER_INFORMATION' ? extractOrderNumbers(query) : []

  const [
    productSearch,
    profile,
    hours,
    openStatus,
    delivery,
    deliveryZones,
    payment,
    knowledgeBundle,
    customer,
    topicRules,
    scopeGuard,
  ] = await Promise.all([
    sources.includes('products') || sources.includes('inventory') ? searchProducts(supabase, businessId, query) : null,
    sources.includes('profile') ? getBusinessProfileData(supabase, businessId) : null,
    sources.includes('hours') ? getHoursData(supabase, businessId) : null,
    sources.includes('hours') ? getIsOpen(supabase, businessId) : null,
    sources.includes('delivery') ? getDeliveryData(supabase, businessId) : null,
    sources.includes('delivery') ? getDeliveryZones(supabase, businessId) : null,
    sources.includes('payment') ? getPaymentData(supabase, businessId) : null,
    sources.includes('faqs') || sources.includes('policies') || sources.includes('knowledge')
      ? searchKnowledgeBundle(supabase, businessId, query)
      : null,
    sources.includes('customer') || (sources.includes('recommendations') && Boolean(customerId))
      ? getCustomerData(supabase, businessId, customerId)
      : null,
    includeOptionalAiConfig ? getTopicRules(supabase, businessId) : Promise.resolve([]),
    includeOptionalAiConfig ? getScopeGuard(supabase, businessId) : Promise.resolve(null),
  ])

  let orders: Awaited<ReturnType<typeof getCustomerOrders>> = []
  if (sources.includes('orders')) {
    if (orderNumbers.length > 0) {
      const found = await Promise.all(
        orderNumbers.map((orderNumber) => getOrderByNumber(supabase, businessId, customerId, orderNumber)),
      )
      orders = found.filter((order) => order !== null) as typeof orders
    } else {
      orders = await getCustomerOrders(supabase, businessId, customerId)
    }
  }

  // Phase 6: deterministic recommendations + (verified) customer intelligence.
  let recommendationData: RecommendationSourceData | null = null
  if (sources.includes('recommendations') && productSearch) {
    recommendationData = await getRecommendationSourceData({
      supabase,
      businessId,
      productSearch,
      customerId: intent === 'PRODUCT_RECOMMENDATION' ? customerId : null,
      customerName: customer?.name ?? null,
    })
  }

  // --- Provenance ---------------------------------------------------------

  if (productSearch) {
    for (const product of productSearch.products) {
      provenance.push(provenanceEntry('products', 'verified', product.id, product.name))
    }
    if (productSearch.products.length === 0) {
      provenance.push(provenanceEntry('products', 'unavailable', businessId))
    }
    const verifiedStock = productSearch.products.filter((product) => product.stock.verified)
    if (sources.includes('inventory')) {
      if (verifiedStock.length > 0) {
        provenance.push(provenanceEntry('inventory', 'verified', businessId))
      } else {
        provenance.push(provenanceEntry('inventory', 'unavailable', businessId))
      }
    }
  }

  if (profile) provenance.push(provenanceEntry('profile', 'verified', profile.id))
  else if (sources.includes('profile')) provenance.push(provenanceEntry('profile', 'unavailable', businessId))

  if (hours && hours.length > 0) {
    provenance.push(provenanceEntry('hours', openStatus?.open != null ? 'verified' : 'partial', businessId))
  } else if (sources.includes('hours')) {
    provenance.push(provenanceEntry('hours', 'unavailable', businessId))
  }

  if (delivery) provenance.push(provenanceEntry('delivery', 'verified', delivery.id))
  else if (sources.includes('delivery')) provenance.push(provenanceEntry('delivery', 'unavailable', businessId))
  if (deliveryZones && deliveryZones.length > 0) {
    for (const z of deliveryZones) provenance.push(provenanceEntry('delivery', 'verified', z.id, z.name))
  }

  if (payment) provenance.push(provenanceEntry('payment', 'verified', payment.id))
  else if (sources.includes('payment')) provenance.push(provenanceEntry('payment', 'unavailable', businessId))

  if (knowledgeBundle) {
    if (sources.includes('faqs')) {
      if (knowledgeBundle.faqs.length > 0) {
        for (const faq of knowledgeBundle.faqs) provenance.push(provenanceEntry('faqs', 'verified', faq.id, faq.title))
      } else {
        provenance.push(provenanceEntry('faqs', 'unavailable', businessId))
      }
    }
    if (sources.includes('policies')) {
      if (knowledgeBundle.policies.length > 0) {
        for (const policy of knowledgeBundle.policies)
          provenance.push(provenanceEntry('policies', 'verified', policy.id, policy.title))
      } else {
        provenance.push(provenanceEntry('policies', 'unavailable', businessId))
      }
    }
    if (sources.includes('knowledge')) {
      if (knowledgeBundle.knowledge.length > 0) {
        for (const item of knowledgeBundle.knowledge)
          provenance.push(provenanceEntry('knowledge', 'verified', item.id, item.title))
      } else {
        provenance.push(provenanceEntry('knowledge', 'unavailable', businessId))
      }
    }
  }

  if (customer) provenance.push(provenanceEntry('customer', 'verified', customer.id, customer.name))
  else if (sources.includes('customer') && customerId) provenance.push(provenanceEntry('customer', 'unavailable', businessId))

  if (recommendationData) {
    if (recommendationData.recommendations.length > 0) {
      provenance.push(provenanceEntry('recommendations', 'verified', businessId))
    } else {
      provenance.push(provenanceEntry('recommendations', 'unavailable', businessId))
    }
    if (intent === 'PRODUCT_RECOMMENDATION' && customerId) {
      if (recommendationData.customerIntelligence) {
        provenance.push(provenanceEntry('customer_intelligence', 'verified', businessId))
      } else {
        provenance.push(provenanceEntry('customer_intelligence', 'unavailable', businessId))
      }
    }
  }

  if (sources.includes('orders')) {
    if (orders.length > 0) {
      for (const order of orders) provenance.push(provenanceEntry('orders', 'verified', order.id, order.orderNumber))
    } else if (customerId) {
      provenance.push(provenanceEntry('orders', 'partial', businessId))
    } else {
      provenance.push(provenanceEntry('orders', 'unavailable', businessId))
    }
  }

  // For every manager turn, attach a lightweight business-state summary so the
  // LLM has structural grounding regardless of intent classification.  This is
  // deliberately skipped for customer-facing turns (isManager is the gate).
  let businessStateSummary: import('./sources').BusinessStateSummary | undefined
  if (input.isManager) {
    businessStateSummary = await getBusinessStateSummary(supabase, businessId)
  }

  return {
    businessId: business.id,
    businessName: business.name,
    businessSlug: business.slug,
    businessDescription: business.description,

    query,
    intent,
    currentTimeIso: now.toISOString(),
    timezone: profile?.timezone ?? 'UTC',

    profile,
    hours: hours ?? [],
    isOpenNow: openStatus?.open ?? null,
    delivery,
    deliveryZones: deliveryZones ?? [],
    payment,
    faqs: knowledgeBundle?.faqs ?? [],
    policies: knowledgeBundle?.policies ?? [],
    knowledge: knowledgeBundle?.knowledge ?? [],
    products: productSearch?.products ?? [],
    productSubIntent: productSearch?.subIntent,
    orders,
    customer,
    recommendations: recommendationData?.recommendations ?? [],
    customerIntelligence: recommendationData?.customerIntelligence ?? null,

    topicRules: topicRules ?? [],
    scopeGuard: scopeGuard ?? null,

    provenance,
    ...(businessStateSummary ? { businessStateSummary } : {}),
  }
}
