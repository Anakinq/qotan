/**
 * Phase 9 — Automation idempotency key generation.
 *
 * Reuses sha256Hex and canonicalJson from lib/actions/idempotency.ts.
 * Generates deterministic keys based on businessId + ruleId + triggerType
 * + entityId + time bucket.
 *
 * Scheduled events use a deterministic occurrence identity.
 * Inventory low-stock uses edge-trigger semantics (state tracking).
 */

import { IDEMPOTENCY_TIME_BUCKET_MS } from './constants'
import type { TriggerType } from './types'

// Re-export for consumers; import locally for internal use
export { canonicalJson, sha256Hex } from '@/lib/actions/idempotency'
import { sha256Hex } from '@/lib/actions/idempotency'

/**
 * Build an idempotency key for a normal event-triggered automation run.
 * The same (business, rule, trigger, entity) within a 1-minute window
 * always produces the same key.
 */
export function buildEventIdempotencyKey(
  businessId: string,
  ruleId: string,
  triggerType: TriggerType,
  entityId: string,
  now: Date = new Date(),
): string {
  const bucket = Math.floor(now.getTime() / IDEMPOTENCY_TIME_BUCKET_MS)
  return sha256Hex(
    ['event', businessId, ruleId, triggerType, entityId, String(bucket)].join('|'),
  )
}

/**
 * Build an idempotency key for a scheduled automation run.
 * Uses the ruleId + scheduled occurrence time, not an entity ID.
 */
export function buildScheduleIdempotencyKey(
  businessId: string,
  ruleId: string,
  scheduledAt: Date,
): string {
  const bucket = Math.floor(scheduledAt.getTime() / IDEMPOTENCY_TIME_BUCKET_MS)
  return sha256Hex(
    ['schedule', businessId, ruleId, String(bucket)].join('|'),
  )
}

/**
 * Build an idempotency key for inventory low-stock detection.
 * Uses the ruleId + product_id. Resets when inventory recovers above
 * threshold and drops again (tracked by the inventory state, not the key).
 */
export function buildInventoryIdempotencyKey(
  businessId: string,
  ruleId: string,
  productId: string,
): string {
  // Use the current hour as the time bucket so alerts don't repeat
  // every minute while stock remains low, but can re-alert after
  // stock recovers and drops again.
  const hourBucket = Math.floor(Date.now() / (60 * 60 * 1000))
  return sha256Hex(
    ['inventory', businessId, ruleId, productId, String(hourBucket)].join('|'),
  )
}
