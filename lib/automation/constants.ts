/**
 * Phase 9 — Business Automation constants.
 */

import type {
  AutomationActionType,
  AutomationStatus,
  AutomationRunStatus,
  TriggerType,
} from './types'

// ---------------------------------------------------------------------------
// Status arrays
// ---------------------------------------------------------------------------

export const AUTOMATION_STATUSES: readonly AutomationStatus[] = [
  'draft',
  'pending_approval',
  'approved',
  'active',
  'paused',
  'disabled',
  'archived',
]

export const AUTOMATION_RUN_STATUSES: readonly AutomationRunStatus[] = [
  'queued',
  'processing',
  'succeeded',
  'failed',
  'skipped',
]

// ---------------------------------------------------------------------------
// Trigger / action arrays
// ---------------------------------------------------------------------------

export const TRIGGER_TYPES: readonly TriggerType[] = [
  'customer.created',
  'order.created',
  'order.completed',
  'order.cancelled',
  'payment.succeeded',
  'payment.failed',
  'inventory.low_stock',
  'campaign.published',
  'scheduled_time_reached',
  'conversation.created',
  'conversation.escalated',
  'conversation.resolved',
  'message.received',
  'message.sent',
]

export const AUTOMATION_ACTION_TYPES: readonly AutomationActionType[] = [
  'send_message',
  'publish_content',
  'notify_staff',
  'assign_conversation',
  'close_conversation',
  'escalate_conversation',
]

// ---------------------------------------------------------------------------
// Queue / retry parameters (matches marketing publication values)
// ---------------------------------------------------------------------------

export const AUTOMATION_MAX_ATTEMPTS = 3

export const AUTOMATION_RETRY_BACKOFF_MS = [60_000, 300_000, 1_800_000] as const

export const AUTOMATION_CLAIM_TTL_MS = 5 * 60 * 1000

export const AUTOMATION_BATCH_SIZE = 10

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

export const MAX_AUTOMATION_NAME_LENGTH = 200
export const MAX_AUTOMATION_DESCRIPTION_LENGTH = 2_000
export const MAX_AUTOMATION_CONDITIONS = 10
export const MAX_AUTOMATION_ACTIONS = 10
export const MAX_SEND_MESSAGE_LENGTH = 2_000
export const MAX_NOTIFY_TITLE_LENGTH = 200
export const MAX_NOTIFY_MESSAGE_LENGTH = 2_000
export const MAX_EXECUTION_DEPTH = 5
export const MAX_IDEMPOTENCY_KEY_LENGTH = 256
export const MAX_REJECTION_REASON_LENGTH = 1_000

// ---------------------------------------------------------------------------
// Time buckets for idempotency (1 minute windows)
// ---------------------------------------------------------------------------

export const IDEMPOTENCY_TIME_BUCKET_MS = 60_000

// ---------------------------------------------------------------------------
// Supported condition fields
// ---------------------------------------------------------------------------

export const SUPPORTED_CONDITION_FIELDS = [
  'customer.segment',
  'customer.order_count',
  'customer.total_spend',
  'customer.days_inactive',
  'order.total',
  'order.status',
  'order.item_count',
  'order.channel',
  'payment.status',
  'payment.amount',
  'inventory.quantity',
  'inventory.threshold',
  'inventory.product_name',
  'campaign.name',
  'conversation.status',
  'conversation.channel',
  'conversation.unread_count',
  'conversation.assigned_to',
] as const

// ---------------------------------------------------------------------------
// Audit action helpers
// ---------------------------------------------------------------------------

export const AUTOMATION_AUDIT_ACTIONS = [
  'automation.created',
  'automation.updated',
  'automation.submitted',
  'automation.approved',
  'automation.rejected',
  'automation.enabled',
  'automation.paused',
  'automation.disabled',
  'automation.archived',
  'automation.triggered',
  'automation.run_started',
  'automation.run_succeeded',
  'automation.run_failed',
  'automation.run_skipped',
] as const
