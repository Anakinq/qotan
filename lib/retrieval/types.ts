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
  payment: BusinessPaymentInfo | null
  faqs: RetrievedKnowledgeItem[]
  policies: RetrievedKnowledgeItem[]
  knowledge: RetrievedKnowledgeItem[]
  products: RetrievedProduct[]
  orders: RetrievedOrder[]
  customer: RetrievedCustomer | null

  provenance: ProvenanceEntry[]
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
