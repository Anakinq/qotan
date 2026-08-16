/**
 * Customer segmentation (Phase 6) — deterministic rules over customer
 * intelligence metrics.
 *
 * All thresholds live HERE, in one place — they are never scattered across
 * routes, components or AI prompts. Rules are pure and testable; a customer
 * may belong to multiple segments (a high-value customer can also be at
 * risk), and `primary` picks the single most actionable one.
 */

import type { CustomerIntelligenceMetrics } from './intelligence'

/**
 * Centralized segmentation thresholds. Change here, everywhere.
 */
export const SEGMENTATION_CONFIG = {
  /** A customer whose last purchase is within this many days is active. */
  activeWindowDays: 90,
  /** Between active and this window the customer is at risk of churning. */
  atRiskWindowDays: 180,
  /** Lifetime spend above this marks a high-value customer. */
  highValueMinSpend: 100_000,
  /** This many non-cancelled orders marks a frequent customer. */
  frequentMinOrders: 5,
  /** First purchase within this many days marks a new customer. */
  newCustomerWindowDays: 30,
} as const

export type CustomerSegment = 'new' | 'active' | 'inactive' | 'high_value' | 'frequent' | 'at_risk'

export interface SegmentResult {
  segments: CustomerSegment[]
  primary: CustomerSegment | null
}

/** Which segment wins when several apply. Documented, testable precedence. */
const PRIMARY_PRECEDENCE: readonly CustomerSegment[] = [
  'high_value',
  'at_risk',
  'frequent',
  'new',
  'active',
  'inactive',
]

export function segmentCustomer(metrics: CustomerIntelligenceMetrics): SegmentResult {
  const segments = new Set<CustomerSegment>()

  if (metrics.orderCount === 0) {
    segments.add('inactive')
    return { segments: [...segments], primary: 'inactive' }
  }

  const daysSinceLast = metrics.daysSinceLastPurchase
  const daysSinceFirst = metrics.daysSinceFirstPurchase

  if (daysSinceFirst !== null && daysSinceFirst <= SEGMENTATION_CONFIG.newCustomerWindowDays) {
    segments.add('new')
  }

  if (daysSinceLast !== null && daysSinceLast <= SEGMENTATION_CONFIG.activeWindowDays) {
    segments.add('active')
  } else {
    segments.add('inactive')
  }

  if (
    daysSinceLast !== null &&
    daysSinceLast > SEGMENTATION_CONFIG.activeWindowDays &&
    daysSinceLast <= SEGMENTATION_CONFIG.atRiskWindowDays
  ) {
    segments.add('at_risk')
  }

  if (metrics.totalSpend >= SEGMENTATION_CONFIG.highValueMinSpend) {
    segments.add('high_value')
  }

  if (metrics.orderCount >= SEGMENTATION_CONFIG.frequentMinOrders) {
    segments.add('frequent')
  }

  const list = [...segments]
  const primary = PRIMARY_PRECEDENCE.find((segment) => segments.has(segment)) ?? null
  return { segments: list, primary }
}
