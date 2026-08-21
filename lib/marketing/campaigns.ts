/**
 * Campaign lifecycle state machine (Phase 7).
 *
 * Follows the same pattern as lib/channels/lifecycle.ts — a transition table
 * with an assertion function. All status changes are audit-logged.
 *
 * Campaign transitions:
 *   draft -> pending_approval -> approved -> publishing -> published
 *                                        \-> partially_published
 *                                        \-> failed
 *   any non-terminal -> cancelled
 */

import { CampaignStateError, MarketingAuthorizationError } from './errors'
import { CAMPAIGN_STATUSES } from './constants'
import { dispatchAutomationEvent } from '@/lib/automation/dispatch-hook'
import { logger } from '@/lib/logger'
import type { CampaignStatus } from './types'

// ---------------------------------------------------------------------------
// Transition table
// ---------------------------------------------------------------------------

export const CAMPAIGN_LIFECYCLE_TRANSITIONS: Record<CampaignStatus, readonly CampaignStatus[]> = {
  draft: ['pending_approval', 'cancelled'],
  pending_approval: ['approved', 'draft', 'cancelled'],
  approved: ['publishing', 'cancelled'],
  publishing: ['published', 'partially_published', 'failed', 'cancelled'],
  published: [],   // terminal
  partially_published: [],  // terminal
  failed: [],      // terminal
  cancelled: [],   // terminal
}

// ---------------------------------------------------------------------------
// Assertion
// ---------------------------------------------------------------------------

export function assertCampaignTransition(from: CampaignStatus, to: CampaignStatus): void {
  const allowed = CAMPAIGN_LIFECYCLE_TRANSITIONS[from]
  if (!allowed || !allowed.includes(to)) {
    throw new CampaignStateError(
      `Cannot transition campaign from "${from}" to "${to}". Allowed: ${allowed?.join(', ') ?? 'none'}.`,
    )
  }
}

// ---------------------------------------------------------------------------
// Lifecycle helpers
// ---------------------------------------------------------------------------

/**
 * Transition a campaign to a new status. Enforces the state machine, sets
 * timestamps, and audit-logs the transition.
 */
export async function transitionCampaignStatus(
  supabase: any,
  businessId: string,
  campaignId: string,
  toStatus: CampaignStatus,
  userId: string,
  extra?: { cancelReason?: string },
): Promise<void> {
  // Read current campaign
  const { data: campaign, error: fetchError } = await supabase
    .from('marketing_campaigns')
    .select('status, business_id')
    .eq('id', campaignId)
    .eq('business_id', businessId)
    .single()

  if (fetchError || !campaign) {
    throw new CampaignStateError('Campaign not found.')
  }

  const fromStatus = campaign.status as CampaignStatus
  assertCampaignTransition(fromStatus, toStatus)

  // Build update payload
  const update: Record<string, unknown> = {
    status: toStatus,
    updated_at: new Date().toISOString(),
  }

  if (toStatus === 'pending_approval') {
    // Submitting for approval — clear any previous approval
    update.approved_by = null
    update.approved_at = null
  }

  if (toStatus === 'approved') {
    update.approved_by = userId
    update.approved_at = new Date().toISOString()
  }

  if (toStatus === 'cancelled') {
    update.cancelled_at = new Date().toISOString()
    if (extra?.cancelReason) {
      update.cancel_reason = extra.cancelReason
    }
  }

  // CAS-guarded update
  const { error: updateError } = await supabase
    .from('marketing_campaigns')
    .update(update)
    .eq('id', campaignId)
    .eq('business_id', businessId)
    .eq('status', fromStatus) // CAS guard

  if (updateError) {
    throw new CampaignStateError(`Failed to update campaign: ${updateError.message}`)
  }

  // Audit log
  const action = `campaign.${toStatus === 'pending_approval' ? 'submitted_for_approval' : toStatus}`
  await auditCampaignTransition(supabase, businessId, campaignId, action, fromStatus, toStatus, userId)

  // Automation dispatch: campaign.published
  if (toStatus === 'published') {
    dispatchAutomationEvent({
      supabase,
      businessId,
      triggerType: 'campaign.published',
      entityId: campaignId,
      entityType: 'campaign',
      context: { from: fromStatus, to: toStatus },
    })
  }
}

/**
 * Audit log for campaign transitions.
 */
async function auditCampaignTransition(
  supabase: any,
  businessId: string,
  campaignId: string,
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
      entity_type: 'marketing_campaign',
      entity_id: campaignId,
      metadata: {
        from_status: fromStatus,
        to_status: toStatus,
      },
    })
  } catch {
    // Audit failures are non-blocking — log but don't throw
    logger.error('Failed to audit campaign transition', { action, businessId, campaignId, fromStatus, toStatus })
  }
}
