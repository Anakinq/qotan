import type {
  Business,
  BusinessDelivery,
  BusinessFaq,
  BusinessPaymentInfo,
  BusinessPolicy,
  BusinessProfile,
  Customer,
  Inventory,
  KnowledgeDocument,
  Order,
  Product,
} from '@/lib/types/database'

import type { QueryIntent, RetrievalSourceName } from './intents'
import type { ProductSubIntent } from './product-subintent'

export type { BusinessDelivery, BusinessPaymentInfo, BusinessProfile }

export type ProvenanceState = 'verified' | 'partial' | 'unavailable' | 'conflicting'

export interface ProvenanceEntry {
  sourceType: RetrievalSourceName
  sourceId: string
  title?: string
  state: ProvenanceState
}

export type StockState = 'in_stock' | 'low_stock' | 'out_of_stock' | 'unknown'

export interface StockStatus {
  state: StockState
  quantity: number | null
  verified: boolean
}

export interface RetrievedProduct {
  id: string
  name: string
  description: string | null
  sku: string | null
  price: number
  currency: string
  availability: string
  status: string
  categoryName: string | null
  stock: StockStatus
  matchedBy: 'name' | 'sku' | 'description'
}

export interface RetrievedOrder {
  id: string
  orderNumber: string
  status: string
  paymentStatus: string
  total: number
  currency: string
  createdAt: string
}

export interface RetrievedKnowledgeItem {
  id: string
  title: string
  snippet: string
  contentType: 'faq' | 'policy' | 'document'
}

export interface RetrievedCustomer {
  id: string
  name: string
}

/**
 * A deterministic, evidence-based recommendation. Deliberately minimal:
 * internal ids are omitted and cost/margin NEVER appear — this is the shape
 * that is safe to render to a customer.
 */
export interface RetrievedRecommendation {
  productName: string
  price: number | null
  currency: string
  kind: 'cross_sell' | 'upsell' | 'alternative' | 'frequently_bought'
  reason: string
}

/** Customer intelligence for the AI context — spend/times only, no cost. */
export interface RetrievedCustomerIntelligence {
  orderCount: number
  totalSpend: number
  averageOrderValue: number | null
  firstPurchaseAt: string | null
  lastPurchaseAt: string | null
  daysSinceLastPurchase: number | null
  preferredProducts: { productName: string; quantity: number }[]
  segments: string[]
}

/** Topic rule for AI behavior control (Phase 5.2). */
export interface TopicRule {
  id: string
  businessId: string
  ruleType: 'always_handoff' | 'never_discuss'
  topic: string
  description: string | null
  createdAt: string
  updatedAt: string
}

/** Scope guard configuration (Phase 5.3). */
export interface ScopeGuard {
  id: string
  businessId: string
  enabled: boolean
  allowedTopics: string[]
  blockedTopics: string[]
  strictness: 'low' | 'medium' | 'high'
  redirectMessage: string
  createdAt: string
  updatedAt: string
}

export interface RetrievedHoursDay {
  dayOfWeek: number
  openTime: string | null
  closeTime: string | null
  isClosed: boolean
  label: string | null
}

export interface BusinessContext {
  businessId: string
  businessName: string
  businessSlug: string | null
  businessDescription: string | null

  query: string
  intent: QueryIntent
  currentTimeIso: string
  timezone: string | null

  profile: BusinessProfile | null
  hours: RetrievedHoursDay[]
  isOpenNow: boolean | null
  delivery: BusinessDelivery | null
  deliveryZones?: import('@/lib/types/database').BusinessDeliveryZone[]
  payment: BusinessPaymentInfo | null
  faqs: RetrievedKnowledgeItem[]
  policies: RetrievedKnowledgeItem[]
  knowledge: RetrievedKnowledgeItem[]
  products: RetrievedProduct[]
  productSubIntent?: ProductSubIntent
  orders: RetrievedOrder[]
  customer: RetrievedCustomer | null
  recommendations: RetrievedRecommendation[]
  customerIntelligence: RetrievedCustomerIntelligence | null

  topicRules: TopicRule[]

  provenance: ProvenanceEntry[]

  businessStateSummary?: import('./sources').BusinessStateSummary

  scopeGuard: ScopeGuard | null
}

export interface RetrievalSourceResult {
  products: RetrievedProduct[]
  inventory: RetrievedProduct[]
  profile: BusinessProfile | null
  hours: RetrievedHoursDay[]
  delivery: BusinessDelivery | null
  payment: BusinessPaymentInfo | null
  faqs: RetrievedKnowledgeItem[]
  policies: RetrievedKnowledgeItem[]
  knowledge: RetrievedKnowledgeItem[]
  customer: RetrievedCustomer | null
  orders: RetrievedOrder[]
  recommendations: RetrievedRecommendation[]
  customerIntelligence: RetrievedCustomerIntelligence | null
}

export type RetrievedBusiness = Pick<Business, 'id' | 'name' | 'slug' | 'description'>

export interface ProductRow extends Product {
  product_inventory?: Inventory | Inventory[] | null
  categories?: { name: string | null } | { name: string | null }[] | null
}

export interface CustomerRow extends Customer {}

export interface OrderRow extends Order {}

export interface KnowledgeRow extends KnowledgeDocument {}

export interface FaqRow extends BusinessFaq {}

export interface PolicyRow extends BusinessPolicy {}
