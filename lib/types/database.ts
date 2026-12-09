export type BusinessRole = 'owner' | 'admin' | 'staff'

export type IntegrationProvider = 'whatsapp' | 'paystack'

export interface Profile {
  id: string
  email: string
  full_name: string | null
  avatar_url: string | null
  status: string
  created_at: string
  updated_at: string
}

export interface Business {
  id: string
  name: string
  slug: string | null
  logo: string | null
  description: string | null
  status: string
  owner_id: string
  onboarding_state: string | null
  created_at: string
  updated_at: string
}

export type UserBusiness = Business & { role: BusinessRole }

export interface BusinessMember {
  id: string
  business_id: string
  user_id: string
  role: BusinessRole
  status: string
  created_at: string
  updated_at: string
}

export interface BusinessMemberWithProfile extends BusinessMember {
  email: string | null
  full_name: string | null
}

export interface AuditLog {
  id: string
  user_id: string | null
  business_id: string | null
  action: string
  table_name: string
  record_id: string | null
  old_data: Record<string, unknown> | null
  new_data: Record<string, unknown> | null
  ip_address: string | null
  user_agent: string | null
  created_at: string
}

export interface IntegrationConnection {
  id: string
  business_id: string
  provider: IntegrationProvider
  status: 'connected' | 'disconnected' | 'error'
  external_id: string | null
  phone_number: string | null
  last_error: string | null
  connected_at: string | null
  created_at: string
  updated_at: string
}

// ---------------------------------------------------------------------------
// Phase 4.4A — Channel Architecture & Identity Foundation
// ---------------------------------------------------------------------------

export type ChannelType =
  | 'web'
  | 'telegram'
  | 'whatsapp'
  | 'instagram'
  | 'facebook'
  | 'x'
  | 'tiktok'
  | 'email'
  | 'whapi'

export type ChannelConnectionStatus = 'connected' | 'disconnected' | 'error'

export interface ChannelConnection {
  id: string
  business_id: string
  channel: ChannelType
  display_name: string
  external_account_id: string | null
  status: ChannelConnectionStatus
  enabled: boolean
  config_metadata: Record<string, unknown>
  webhook_secret_id: string | null
  meta_app_secret_id: string | null
  outbound_secret_id?: string | null
  last_error: string | null
  last_error_at: string | null
  last_webhook_at: string | null
  last_outbound_at: string | null
  connected_at: string | null
  created_at: string
  updated_at: string
}

export type ChannelMessageType =
  | 'text'
  | 'image'
  | 'document'
  | 'audio'
  | 'video'
  | 'sticker'
  | 'location'
  | 'contacts'
  | 'unsupported'

export type ChannelMessageStatus = 'received' | 'processed' | 'failed' | 'deduplicated' | 'rejected' | 'unsupported'

export interface ChannelIdentity {
  id: string
  business_id: string
  channel_connection_id: string
  channel: ChannelType
  external_user_id: string
  external_username: string | null
  display_name: string | null
  customer_id: string | null
  metadata: Record<string, unknown>
  last_seen_at: string
  created_at: string
  updated_at: string
}

export interface ChannelMessage {
  id: string
  business_id: string
  channel: ChannelType
  channel_connection_id: string
  channel_identity_id: string | null
  conversation_id: string | null
  external_message_id: string
  external_conversation_id: string | null
  direction: 'inbound' | 'outbound'
  message_type: ChannelMessageType
  text: string | null
  metadata: Record<string, unknown>
  status: ChannelMessageStatus
  error: string | null
  processed_at: string | null
  created_at: string
}

// ---------------------------------------------------------------------------
// Phase 2 — Business core
// ---------------------------------------------------------------------------

export type CategoryStatus = 'active' | 'inactive'

export interface Category {
  id: string
  business_id: string
  name: string
  description: string | null
  status: CategoryStatus
  created_at: string
  updated_at: string
}

export type ProductStatus = 'active' | 'inactive' | 'archived'
export type ProductAvailability = 'available' | 'unavailable'
export type InventoryStatus = 'in_stock' | 'low_stock' | 'out_of_stock'

export interface Product {
  id: string
  business_id: string
  category_id: string | null
  name: string
  description: string | null
  sku: string | null
  price: number
  currency: string
  images: string[]
  cost_price: number | null
  status: ProductStatus
  availability: ProductAvailability
  created_at: string
  updated_at: string
}

export interface Inventory {
  id: string
  business_id: string
  product_id: string
  variant_id: string | null
  quantity: number
  low_stock_threshold: number
  updated_at: string
}

export type InventoryMovementType = 'RESTOCK' | 'SALE' | 'MANUAL_ADJUSTMENT' | 'RETURN' | 'CORRECTION'

export interface InventoryMovement {
  id: string
  business_id: string
  product_id: string
  variant_id: string | null
  previous_quantity: number
  new_quantity: number
  change: number
  type: InventoryMovementType
  reason: string | null
  reference_id: string | null
  actor: string | null
  created_at: string
}

export type CustomerStatus = 'active' | 'inactive'

export interface Customer {
  id: string
  business_id: string
  name: string
  phone: string | null
  email: string | null
  address: string | null
  notes: string | null
  status: CustomerStatus
  created_at: string
  updated_at: string
}

export type OrderStatus = 'pending' | 'confirmed' | 'processing' | 'ready' | 'completed' | 'cancelled'
export type PaymentStatus = 'unpaid' | 'pending' | 'paid' | 'failed' | 'refunded'

export interface Order {
  id: string
  business_id: string
  customer_id: string | null
  order_number: string
  status: OrderStatus
  payment_status: PaymentStatus
  subtotal: number
  discount: number
  total: number
  currency: string
  notes: string | null
  created_at: string
  updated_at: string
}

export interface OrderItem {
  id: string
  order_id: string
  business_id: string
  product_id: string | null
  product_name: string
  unit_price: number
  quantity: number
  subtotal: number
}

export interface OrderWithItems extends Order {
  customer: Pick<Customer, 'id' | 'name' | 'phone' | 'email'> | null
  items: OrderItem[]
}

export type PaymentLedgerStatus = 'pending' | 'successful' | 'failed' | 'refunded'

export interface Payment {
  id: string
  business_id: string
  order_id: string
  amount: number
  currency: string
  status: PaymentLedgerStatus
  provider: string | null
  provider_reference: string | null
  paid_at: string | null
  created_at: string
  updated_at: string
}

export interface BusinessSummary {
  productCount: number
  activeProductCount: number
  lowStockCount: number
  customerCount: number
  pendingOrderCount: number
  completedOrderCount: number
  recentOrders: OrderWithItems[]
}

// ---------------------------------------------------------------------------
// Phase 3 — Business knowledge & intelligence layer
// ---------------------------------------------------------------------------

export interface BusinessProfile {
  id: string
  business_id: string
  phone: string | null
  email: string | null
  website: string | null
  address: string | null
  city: string | null
  state: string | null
  country: string
  timezone: string
  currency: string
  industry: string | null
  support_email: string | null
  support_phone: string | null
  social_links: Record<string, string>
  created_at: string
  updated_at: string
}

/** ISO week: 1 = Monday ... 7 = Sunday */
export type DayOfWeek = 1 | 2 | 3 | 4 | 5 | 6 | 7

export interface BusinessHours {
  id: string
  business_id: string
  day_of_week: DayOfWeek
  open_time: string
  close_time: string
  is_closed: boolean
  label: string | null
  created_at: string
  updated_at: string
}

export interface BusinessDelivery {
  id: string
  business_id: string
  delivery_available: boolean
  delivery_fee: number
  free_delivery_threshold: number | null
  estimated_minutes: number | null
  notes: string | null
  created_at: string
  updated_at: string
}

export interface BusinessDeliveryZone {
  id: string
  business_id: string
  name: string
  fee: number
  free_delivery_threshold: number | null
  estimated_minutes: number | null
  is_active: boolean
  created_at: string
  updated_at: string
}

export interface BusinessPaymentInfo {
  id: string
  business_id: string
  accepted_methods: string[]
  bank_name: string | null
  account_name: string | null
  account_number: string | null
  payment_instructions: string | null
  created_at: string
  updated_at: string
}

export type PolicyType =
  | 'return'
  | 'refund'
  | 'cancellation'
  | 'delivery'
  | 'payment'
  | 'privacy'
  | 'customer_service'
  | 'other'

export interface BusinessPolicy {
  id: string
  business_id: string
  type: PolicyType
  title: string
  content: string
  is_active: boolean
  created_at: string
  updated_at: string
}

export interface BusinessFaq {
  id: string
  business_id: string
  question: string
  answer: string
  category: string | null
  is_active: boolean
  position: number
  created_at: string
  updated_at: string
}

export type KnowledgeDocumentStatus = 'uploaded' | 'processing' | 'ready' | 'failed'

export interface KnowledgeDocument {
  id: string
  business_id: string
  file_name: string
  storage_path: string
  mime_type: string
  size_bytes: number
  status: KnowledgeDocumentStatus
  status_message: string | null
  title: string | null
  source: string | null
  chunk_count: number
  extracted_at: string | null
  archived_at: string | null
  created_at: string
  updated_at: string
}

export interface KnowledgeChunk {
  id: string
  business_id: string
  document_id: string
  chunk_index: number
  content: string
  source_title: string | null
  source_location: string | null
  created_at: string
}

export type KnowledgeSourceType = 'faq' | 'policy' | 'document'

export interface KnowledgeSearchResult {
  sourceType: KnowledgeSourceType
  id: string
  title: string
  snippet: string
  category?: string | null
  policyType?: string | null
  documentId?: string | null
  documentName?: string | null
  isActive?: boolean
}

export interface BusinessOpenStatus {
  ok: boolean
  open: boolean
  day_closed: boolean
  timezone: string
  day_of_week: number
  local_time: string
  period?: { open_time: string; close_time: string; label?: string | null } | null
  error?: string
}

// ---------------------------------------------------------------------------
// Phase 4.1 — AI customer agent foundation
// ---------------------------------------------------------------------------

export interface AiAgentSettings {
  id: string
  business_id: string
  enabled: boolean
  agent_name: string
  greeting: string
  tone: string
  instructions: string | null
  reply_mode: 'auto' | 'approval' | 'off'
  created_at: string
  updated_at: string
}

export type AiConversationChannel = 'web' | 'telegram' | 'whatsapp' | 'instagram' | 'facebook' | 'x' | 'tiktok' | 'email'
export type AiConversationStatus = 'open' | 'closed' | 'waiting_for_customer' | 'waiting_for_business'

export interface AiConversation {
  id: string
  business_id: string
  customer_id: string | null
  external_id: string | null
  channel: AiConversationChannel
  status: AiConversationStatus
  title: string | null
  created_at: string
  updated_at: string
}

export type AiMessageRole = 'user' | 'assistant' | 'system' | 'tool'

export interface AiMessage {
  id: string
  conversation_id: string
  business_id: string
  role: AiMessageRole
  content: string
  metadata: Record<string, unknown>
  created_at: string
}

export interface AiConversationWithMessages extends AiConversation {
  messages: AiMessage[]
}

// ---------------------------------------------------------------------------
// Phase 6 — Product, Customer & Sales Intelligence
// ---------------------------------------------------------------------------

export type ProductVariantStatus = 'active' | 'inactive' | 'archived'

export interface ProductVariant {
  id: string
  business_id: string
  product_id: string
  sku: string | null
  name: string | null
  price: number | null
  cost_price: number | null
  options: Record<string, string>
  status: ProductVariantStatus
  created_at: string
  updated_at: string
}

export interface ProductVariantWithInventory extends ProductVariant {
  inventory: {
    quantity: number
    low_stock_threshold: number
    status: InventoryStatus
  } | null
}

export interface ProductAttribute {
  id: string
  business_id: string
  product_id: string | null
  variant_id: string | null
  name: string
  value: string
  created_at: string
  updated_at: string
}

export type ProductMediaType = 'image' | 'video' | 'other'

export interface ProductMedia {
  id: string
  business_id: string
  product_id: string | null
  variant_id: string | null
  url: string
  media_type: ProductMediaType
  alt_text: string | null
  position: number
  is_primary: boolean
  created_at: string
  updated_at: string
}

// ---------------------------------------------------------------------------
// Phase 7 — Marketing Engine
// ---------------------------------------------------------------------------

export type CampaignStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'publishing'
  | 'published'
  | 'partially_published'
  | 'failed'
  | 'cancelled'

export type ContentStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'scheduled'
  | 'publishing'
  | 'published'
  | 'partially_published'
  | 'failed'
  | 'cancelled'

export type PublicationStatus = 'queued' | 'processing' | 'sent' | 'failed'

export type MarketingChannel = 'telegram' | 'whatsapp' | 'instagram' | 'facebook' | 'x' | 'email'

export type ContentType = 'text' | 'image_caption' | 'email' | 'link_post'

export type ContentSource = 'ai_generated' | 'manual' | 'manual_edited'

export type TargetSegment =
  | 'all' | 'new' | 'active' | 'inactive' | 'high_value' | 'frequent' | 'at_risk'

export interface MarketingCampaign {
  id: string
  business_id: string
  name: string
  objective: string | null
  description: string | null
  status: CampaignStatus
  target_segment: TargetSegment | null
  start_date: string | null
  end_date: string | null
  created_by: string | null
  approved_by: string | null
  approved_at: string | null
  cancelled_at: string | null
  cancel_reason: string | null
  metadata: Record<string, unknown>
  created_at: string
  updated_at: string
}

export interface MarketingContent {
  id: string
  business_id: string
  campaign_id: string
  channel: MarketingChannel
  content_type: ContentType
  subject: string | null
  body: string
  hashtags: string[] | null
  media_urls: string[] | null
  status: ContentStatus
  scheduled_at: string | null
  timezone: string | null
  source: ContentSource
  is_ai_edited: boolean
  approved_by: string | null
  approved_at: string | null
  rejection_reason: string | null
  published_at: string | null
  metadata: Record<string, unknown>
  created_at: string
  updated_at: string
}

export interface MarketingContentProduct {
  id: string
  business_id: string
  content_id: string
  product_id: string
  variant_id: string | null
  created_at: string
}

export interface MarketingPublication {
  id: string
  business_id: string
  content_id: string
  campaign_id: string
  channel: MarketingChannel
  channel_connection_id: string | null
  status: PublicationStatus
  attempt_count: number
  claimed_at: string | null
  sent_at: string | null
  failed_at: string | null
  last_error: Record<string, unknown> | null
  provider_message_id: string | null
  idempotency_key: string
  metadata: Record<string, unknown>
  created_at: string
  updated_at: string
}

export type { TopicRule, ScopeGuard } from '@/lib/retrieval/types'
