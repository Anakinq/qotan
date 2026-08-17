/**
 * Canonical marketing engine types (Phase 7).
 *
 * These mirror the 017_marketing.sql schema exactly. The marketing layer
 * never reaches into channel or connector internals — it consumes only
 * these types plus the ChannelAdapter contract for publication.
 */

// ---------------------------------------------------------------------------
// Status unions (mirrors CHECK constraints in migration)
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

// ---------------------------------------------------------------------------
// Channel + content type unions (mirrors CHECK constraints)
// ---------------------------------------------------------------------------

/**
 * Subset of channel types that support marketing publication.
 * Instagram, Facebook, X, and Email are schema-allowed but blocked
 * in the publication bridge (adapter not registered for marketing).
 */
export type MarketingChannel = 'telegram' | 'whatsapp' | 'instagram' | 'facebook' | 'x' | 'email'

/** Channels where marketing publication is actually enabled. */
export type PublishableChannel = 'telegram' | 'whatsapp'

export type ContentType = 'text' | 'image_caption' | 'email' | 'link_post'

export type ContentSource = 'ai_generated' | 'manual' | 'manual_edited'

// ---------------------------------------------------------------------------
// Audience / segmentation
// ---------------------------------------------------------------------------

export type TargetSegment =
  | 'all'
  | 'new'
  | 'active'
  | 'inactive'
  | 'high_value'
  | 'frequent'
  | 'at_risk'

// ---------------------------------------------------------------------------
// Entity shapes (Supabase row -> application layer)
// ---------------------------------------------------------------------------

export interface Campaign {
  id: string
  businessId: string
  name: string
  objective: string | null
  description: string | null
  status: CampaignStatus
  targetSegment: TargetSegment | null
  startDate: string | null
  endDate: string | null
  createdBy: string | null
  approvedBy: string | null
  approvedAt: string | null
  cancelledAt: string | null
  cancelReason: string | null
  metadata: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

export interface MarketingContent {
  id: string
  businessId: string
  campaignId: string
  channel: MarketingChannel
  contentType: ContentType
  subject: string | null
  body: string
  hashtags: string[] | null
  mediaUrls: string[] | null
  status: ContentStatus
  scheduledAt: string | null
  timezone: string | null
  source: ContentSource
  isAiEdited: boolean
  approvedBy: string | null
  approvedAt: string | null
  rejectionReason: string | null
  publishedAt: string | null
  metadata: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

export interface ContentProduct {
  id: string
  businessId: string
  contentId: string
  productId: string
  variantId: string | null
  createdAt: string
}

export interface Publication {
  id: string
  businessId: string
  contentId: string
  campaignId: string
  channel: MarketingChannel
  channelConnectionId: string | null
  status: PublicationStatus
  attemptCount: number
  claimedAt: string | null
  sentAt: string | null
  failedAt: string | null
  lastError: Record<string, unknown> | null
  providerMessageId: string | null
  idempotencyKey: string
  metadata: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

// ---------------------------------------------------------------------------
// Input / command shapes
// ---------------------------------------------------------------------------

export interface CreateCampaignInput {
  name: string
  objective?: string
  description?: string
  targetSegment?: TargetSegment
  startDate?: string
  endDate?: string
}

export interface UpdateCampaignInput {
  name?: string
  objective?: string
  description?: string
  targetSegment?: TargetSegment
  startDate?: string
  endDate?: string
}

export interface CreateContentInput {
  campaignId: string
  channel: MarketingChannel
  contentType?: ContentType
  subject?: string
  body: string
  hashtags?: string[]
  mediaUrls?: string[]
  productIds?: string[]
}

export interface UpdateContentInput {
  subject?: string
  body?: string
  hashtags?: string[]
  mediaUrls?: string[]
  productIds?: string[]
}

export interface GenerateContentInput {
  campaignId: string
  channel: MarketingChannel
  productIds?: string[]
  /** Free-form prompt hints — never contain cost/margin/credential data. */
  hints?: string
}

// ---------------------------------------------------------------------------
// Publication bridge
// ---------------------------------------------------------------------------

export interface PublishContentInput {
  contentId: string
  channelConnectionId?: string
}

/** Outcome of the publication bridge's claim-and-send cycle. */
export interface PublishResult {
  publicationId: string
  ok: boolean
  providerMessageId?: string | null
  error?: string | null
}

// ---------------------------------------------------------------------------
// Audit payload
// ---------------------------------------------------------------------------

export type MarketingAuditAction =
  | 'campaign.created'
  | 'campaign.updated'
  | 'campaign.submitted_for_approval'
  | 'campaign.approved'
  | 'campaign.rejected'
  | 'campaign.cancelled'
  | 'campaign.published'
  | 'content.created'
  | 'content.updated'
  | 'content.ai_generated'
  | 'content.submitted_for_approval'
  | 'content.approved'
  | 'content.rejected'
  | 'content.scheduled'
  | 'content.published'
  | 'publication.queued'
  | 'publication.claimed'
  | 'publication.sent'
  | 'publication.failed'
  | 'publication.retried'
