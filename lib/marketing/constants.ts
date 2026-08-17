/**
 * Canonical constants for the marketing engine (Phase 7).
 */

import type {
  CampaignStatus,
  ContentSource,
  ContentStatus,
  ContentType,
  MarketingAuditAction,
  MarketingChannel,
  PublishableChannel,
  PublicationStatus,
  TargetSegment,
} from './types'

// ---------------------------------------------------------------------------
// Status arrays (mirrors CHECK constraints — runtime validation)
// ---------------------------------------------------------------------------

export const CAMPAIGN_STATUSES: readonly CampaignStatus[] = [
  'draft',
  'pending_approval',
  'approved',
  'publishing',
  'published',
  'partially_published',
  'failed',
  'cancelled',
]

export const CONTENT_STATUSES: readonly ContentStatus[] = [
  'draft',
  'pending_approval',
  'approved',
  'scheduled',
  'publishing',
  'published',
  'partially_published',
  'failed',
  'cancelled',
]

export const PUBLICATION_STATUSES: readonly PublicationStatus[] = ['queued', 'processing', 'sent', 'failed']

// ---------------------------------------------------------------------------
// Channel arrays
// ---------------------------------------------------------------------------

export const MARKETING_CHANNELS: readonly MarketingChannel[] = [
  'telegram',
  'whatsapp',
  'instagram',
  'facebook',
  'x',
  'email',
]

/** Channels where actual publication is allowed (adapter registered). */
export const PUBLISHABLE_CHANNELS: readonly PublishableChannel[] = ['telegram', 'whatsapp']

// ---------------------------------------------------------------------------
// Content types + source
// ---------------------------------------------------------------------------

export const CONTENT_TYPES: readonly ContentType[] = ['text', 'image_caption', 'email', 'link_post']

export const CONTENT_SOURCES: readonly ContentSource[] = ['ai_generated', 'manual', 'manual_edited']

// ---------------------------------------------------------------------------
// Audience / segments
// ---------------------------------------------------------------------------

export const TARGET_SEGMENTS: readonly TargetSegment[] = [
  'all',
  'new',
  'active',
  'inactive',
  'high_value',
  'frequent',
  'at_risk',
]

// ---------------------------------------------------------------------------
// Size limits
// ---------------------------------------------------------------------------

export const MAX_CAMPAIGN_NAME_LENGTH = 200

export const MAX_CAMPAIGN_DESCRIPTION_LENGTH = 2_000

export const MAX_CONTENT_BODY_LENGTH = 4_000

export const MAX_CONTENT_SUBJECT_LENGTH = 200

export const MAX_HASHTAG_COUNT = 30

export const MAX_MEDIA_URL_COUNT = 10

export const MAX_IDEMPOTENCY_KEY_LENGTH = 256

export const MAX_CANCEL_REASON_LENGTH = 1_000

export const MAX_REJECTION_REASON_LENGTH = 1_000

// ---------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------

/** Minimum minutes into the future a content item can be scheduled. */
export const MIN_SCHEDULE_AHEAD_MINUTES = 15

/** Maximum days into the future scheduling is allowed. */
export const MAX_SCHEDULE_AHEAD_DAYS = 90

/** Cron interval in minutes for the publication queue processor. */
export const PUBLICATION_CRON_INTERVAL_MINUTES = 5

/** Max claims per cron tick to prevent runaway processing. */
export const PUBLICATION_MAX_CLAIMS_PER_TICK = 50

/** Publication retry backoff in ms (1 min, 5 min, 30 min). */
export const PUBLICATION_RETRY_BACKOFF_MS = [60_000, 300_000_000, 1_800_000] as const

export const PUBLICATION_MAX_ATTEMPTS = 3

// ---------------------------------------------------------------------------
// Audit action helpers
// ---------------------------------------------------------------------------

export const MARKETING_AUDIT_ACTIONS: readonly MarketingAuditAction[] = [
  'campaign.created',
  'campaign.updated',
  'campaign.submitted_for_approval',
  'campaign.approved',
  'campaign.rejected',
  'campaign.cancelled',
  'campaign.published',
  'content.created',
  'content.updated',
  'content.ai_generated',
  'content.submitted_for_approval',
  'content.approved',
  'content.rejected',
  'content.scheduled',
  'content.published',
  'publication.queued',
  'publication.claimed',
  'publication.sent',
  'publication.failed',
  'publication.retried',
]
