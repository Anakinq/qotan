/**
 * Phase 9 — Automation lifecycle state machine.
 *
 * Follows the same pattern as lib/marketing/campaigns.ts — a transition
 * table with an assertion function and CAS-guarded status updates.
 *
 * Automation transitions:
 *   draft → pending_approval | disabled | archived
 *   pending_approval → approved | draft | disabled | archived
 *   approved → active | disabled | archived
 *   active → paused | disabled | archived
 *   paused → active | disabled | archived
 *   disabled → active | archived
 *   archived → (terminal)
 */

import { logger } from '@/lib/logger'

import { AutomationStateError } from './errors'
import type { AutomationStatus, AutomationSchedule } from './types'

// ---------------------------------------------------------------------------
// Transition table
// ---------------------------------------------------------------------------

export const AUTOMATION_LIFECYCLE_TRANSITIONS: Record<AutomationStatus, readonly AutomationStatus[]> = {
  draft: ['pending_approval', 'disabled', 'archived'],
  pending_approval: ['approved', 'draft', 'disabled', 'archived'],
  approved: ['active', 'disabled', 'archived'],
  active: ['paused', 'disabled', 'archived'],
  paused: ['active', 'disabled', 'archived'],
  disabled: ['active', 'archived'],
  archived: [],
}

// ---------------------------------------------------------------------------
// Assertion
// ---------------------------------------------------------------------------

export function assertAutomationTransition(from: AutomationStatus, to: AutomationStatus): void {
  const allowed = AUTOMATION_LIFECYCLE_TRANSITIONS[from]
  if (!allowed || !allowed.includes(to)) {
    throw new AutomationStateError(
      `Cannot transition automation from "${from}" to "${to}". Allowed: ${allowed?.join(', ') ?? 'none'}.`,
    )
  }
}

// ---------------------------------------------------------------------------
// Lifecycle helpers
// ---------------------------------------------------------------------------

/**
 * Transition an automation to a new status. Enforces the state machine,
 * sets timestamps, and audit-logs the transition.
 */
export async function transitionAutomationStatus(
  supabase: any,
  businessId: string,
  ruleId: string,
  toStatus: AutomationStatus,
  userId: string,
  extra?: { rejectionReason?: string },
): Promise<void> {
  const { data: rule, error: fetchError } = await supabase
    .from('automation_rules')
    .select('status, business_id, created_by')
    .eq('id', ruleId)
    .eq('business_id', businessId)
    .single()

  if (fetchError || !rule) {
    throw new AutomationStateError('Automation not found.')
  }

  const fromStatus = rule.status as AutomationStatus
  assertAutomationTransition(fromStatus, toStatus)

  // Enforce submitter != approver
  if (toStatus === 'approved' && rule.created_by === userId) {
    throw new AutomationStateError('The manager who submitted an automation cannot approve their own submission.')
  }

  // Build update payload
  const update: Record<string, unknown> = {
    status: toStatus,
    updated_by: userId,
    updated_at: new Date().toISOString(),
  }

  if (toStatus === 'pending_approval') {
    update.approved_by = null
    update.approved_at = null
    update.rejection_reason = null
  }

  if (toStatus === 'approved') {
    update.approved_by = userId
    update.approved_at = new Date().toISOString()
  }

  if (toStatus === 'draft' && extra?.rejectionReason) {
    update.rejection_reason = extra.rejectionReason
  }

  // CAS-guarded update
  const { error: updateError } = await supabase
    .from('automation_rules')
    .update(update)
    .eq('id', ruleId)
    .eq('business_id', businessId)
    .eq('status', fromStatus)

  if (updateError) {
    throw new AutomationStateError(`Failed to update automation: ${updateError.message}`)
  }

  // Audit log
  const action = `automation.${toStatus === 'pending_approval' ? 'submitted' : toStatus === 'approved' ? 'approved' : toStatus === 'draft' && extra?.rejectionReason ? 'rejected' : toStatus}`
  await auditAutomationTransition(supabase, businessId, ruleId, action, fromStatus, toStatus, userId)
}

/**
 * Audit log for automation transitions. Failures are non-blocking.
 */
async function auditAutomationTransition(
  supabase: any,
  businessId: string,
  ruleId: string,
  action: string,
  fromStatus: string,
  toStatus: string,
  userId: string,
): Promise<void> {
  try {
    await supabase.from('audit_logs').insert({
      business_id: businessId,
      user_id: userId,
      action,
      table_name: 'automation_rules',
      record_id: ruleId,
      metadata: {
        from_status: fromStatus,
        to_status: toStatus,
      },
    })
  } catch {
    logger.error('Failed to audit automation transition', { action, businessId, ruleId, fromStatus, toStatus })
  }
}

// ---------------------------------------------------------------------------
// Schedule computation
// ---------------------------------------------------------------------------

/**
 * Compute the next_run_at for a scheduled rule after it fires.
 *
 * Supports two schedule types:
 *   - one_time: returns null (no next run)
 *   - recurring with interval_hours: adds interval_hours to the fired time
 *   - recurring with cron-like daily: advances to the next matching day
 *
 * Returns null if the next run cannot be computed (e.g. invalid schedule).
 */
export function computeNextRunAt(
  schedule: AutomationSchedule,
  firedAt: Date,
): Date | null {
  const tz = schedule.timezone ?? 'UTC'

  if (schedule.interval_hours && schedule.interval_hours > 0) {
    return new Date(firedAt.getTime() + schedule.interval_hours * 60 * 60 * 1000)
  }

  // time_of_day + day_of_week: advance to next matching day
  if (schedule.time_of_day && schedule.day_of_week) {
    const dayMap: Record<string, number> = {
      sunday: 0, monday: 1, tuesday: 2, wednesday: 3,
      thursday: 4, friday: 5, saturday: 6,
    }
    const targetDay = dayMap[schedule.day_of_week.toLowerCase()]
    if (targetDay === undefined) return null

    const [hours, minutes] = schedule.time_of_day.split(':').map(Number)
    if (isNaN(hours) || isNaN(minutes)) return null

    // Start from firedAt + 1 day, then find next matching day
    const next = new Date(firedAt)
    next.setDate(next.getDate() + 1)
    next.setHours(hours, minutes, 0, 0)

    while (next.getDay() !== targetDay) {
      next.setDate(next.getDate() + 1)
    }

    return next
  }

  // time_of_day only: next occurrence at that time
  if (schedule.time_of_day) {
    const [hours, minutes] = schedule.time_of_day.split(':').map(Number)
    if (isNaN(hours) || isNaN(minutes)) return null

    const next = new Date(firedAt)
    next.setDate(next.getDate() + 1)
    next.setHours(hours, minutes, 0, 0)
    return next
  }

  return null
}
