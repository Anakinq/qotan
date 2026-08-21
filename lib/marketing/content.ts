/**
 * Marketing content lifecycle (Phase 7).
 *
 * Handles CRUD for marketing_content rows and the content↔product junction.
 * Status transitions follow the same lifecycle pattern as campaigns.
 */

import type { CampaignStatus, ContentStatus, MarketingChannel, ContentType, CreateContentInput, UpdateContentInput } from './types'
import { ContentStateError, ContentNotFoundError, CampaignNotFoundError } from './errors'
import { CONTENT_STATUSES } from './constants'
import { logger } from '@/lib/logger'

// ---------------------------------------------------------------------------
// Content transition table
// ---------------------------------------------------------------------------

export const CONTENT_LIFECYCLE_TRANSITIONS: Record<ContentStatus, readonly ContentStatus[]> = {
  draft: ['pending_approval', 'cancelled'],
  pending_approval: ['approved', 'draft', 'cancelled'],
  approved: ['scheduled', 'publishing', 'cancelled'],
  scheduled: ['publishing', 'cancelled'],
  publishing: ['published', 'partially_published', 'failed'],
  published: [],       // terminal
  partially_published: [], // terminal
  failed: [],          // terminal
  cancelled: [],       // terminal
}

export function assertContentTransition(from: ContentStatus, to: ContentStatus): void {
  const allowed = CONTENT_LIFECYCLE_TRANSITIONS[from]
  if (!allowed || !allowed.includes(to)) {
    throw new ContentStateError(
      `Cannot transition content from "${from}" to "${to}". Allowed: ${allowed?.join(', ') ?? 'none'}.`,
    )
  }
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

/**
 * Create a new marketing content item linked to a campaign.
 * Optionally links products via the junction table.
 */
export async function createContent(
  supabase: any,
  businessId: string,
  userId: string,
  input: CreateContentInput,
): Promise<string> {
  // Verify campaign exists and belongs to business
  const { data: campaign, error: campaignError } = await supabase
    .from('marketing_campaigns')
    .select('id, status')
    .eq('id', input.campaignId)
    .eq('business_id', businessId)
    .single()

  if (campaignError || !campaign) {
    throw new CampaignNotFoundError(input.campaignId)
  }

  // Insert content
  const contentRow = {
    business_id: businessId,
    campaign_id: input.campaignId,
    channel: input.channel,
    content_type: input.contentType ?? 'text',
    subject: input.subject ?? null,
    body: input.body,
    hashtags: input.hashtags ?? null,
    media_urls: input.mediaUrls ?? null,
    status: 'draft' as ContentStatus,
    source: 'manual' as const,
    created_by: userId,
  }

  const { data: content, error: contentError } = await supabase
    .from('marketing_content')
    .insert(contentRow)
    .select('id')
    .single()

  if (contentError) {
    throw new ContentStateError(`Failed to create content: ${contentError.message}`)
  }

  // Link products if provided
  if (input.productIds && input.productIds.length > 0) {
    const productLinks = input.productIds.map((productId) => ({
      business_id: businessId,
      content_id: content.id,
      product_id: productId,
    }))

    const { error: linkError } = await supabase
      .from('marketing_content_products')
      .insert(productLinks)

    if (linkError) {
      throw new ContentStateError(`Failed to link products: ${linkError.message}`)
    }
  }

  // Audit
  await auditContent(supabase, businessId, content.id, 'content.created', userId)

  return content.id
}

/**
 * Update content fields (only allowed in draft/pending_approval states).
 */
export async function updateContent(
  supabase: any,
  businessId: string,
  contentId: string,
  input: UpdateContentInput,
): Promise<void> {
  const { data: content, error: fetchError } = await supabase
    .from('marketing_content')
    .select('id, status, business_id')
    .eq('id', contentId)
    .eq('business_id', businessId)
    .single()

  if (fetchError || !content) {
    throw new ContentNotFoundError(contentId)
  }

  const status = content.status as ContentStatus
  if (status !== 'draft' && status !== 'pending_approval') {
    throw new ContentStateError(`Cannot edit content in "${status}" state. Must be draft or pending_approval.`)
  }

  const update: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  }

  if (input.subject !== undefined) update.subject = input.subject
  if (input.body !== undefined) update.body = input.body
  if (input.hashtags !== undefined) update.hashtags = input.hashtags
  if (input.mediaUrls !== undefined) update.media_urls = input.mediaUrls

  // If edited, reset to draft
  if (status === 'pending_approval') {
    update.status = 'draft'
  }

  const { error: updateError } = await supabase
    .from('marketing_content')
    .update(update)
    .eq('id', contentId)
    .eq('business_id', businessId)

  if (updateError) {
    throw new ContentStateError(`Failed to update content: ${updateError.message}`)
  }

  // Update product links if provided
  if (input.productIds !== undefined) {
    // Remove existing links
    await supabase
      .from('marketing_content_products')
      .delete()
      .eq('content_id', contentId)
      .eq('business_id', businessId)

    // Add new links
    if (input.productIds.length > 0) {
      const productLinks = input.productIds.map((productId) => ({
        business_id: businessId,
        content_id: contentId,
        product_id: productId,
      }))

      await supabase.from('marketing_content_products').insert(productLinks)
    }
  }

  await auditContent(supabase, businessId, contentId, 'content.updated', content.created_by)
}

/**
 * Transition content to a new status.
 */
export async function transitionContentStatus(
  supabase: any,
  businessId: string,
  contentId: string,
  toStatus: ContentStatus,
  userId: string,
  extra?: { rejectionReason?: string; scheduledAt?: string; timezone?: string },
): Promise<void> {
  const { data: content, error: fetchError } = await supabase
    .from('marketing_content')
    .select('id, status, business_id')
    .eq('id', contentId)
    .eq('business_id', businessId)
    .single()

  if (fetchError || !content) {
    throw new ContentNotFoundError(contentId)
  }

  const fromStatus = content.status as ContentStatus
  assertContentTransition(fromStatus, toStatus)

  const update: Record<string, unknown> = {
    status: toStatus,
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
    update.rejection_reason = null
  }

  if (toStatus === 'draft' && fromStatus === 'pending_approval') {
    // Rejection — store reason
    if (extra?.rejectionReason) {
      update.rejection_reason = extra.rejectionReason
    }
  }

  if (toStatus === 'scheduled') {
    if (extra?.scheduledAt) {
      update.scheduled_at = extra.scheduledAt
    }
    if (extra?.timezone) {
      update.timezone = extra.timezone
    }
  }

  const { error: updateError } = await supabase
    .from('marketing_content')
    .update(update)
    .eq('id', contentId)
    .eq('business_id', businessId)
    .eq('status', fromStatus) // CAS guard

  if (updateError) {
    throw new ContentStateError(`Failed to transition content: ${updateError.message}`)
  }

  const action = toStatus === 'pending_approval'
    ? 'content.submitted_for_approval'
    : `content.${toStatus}`

  await auditContent(supabase, businessId, contentId, action, userId)
}

/**
 * Fetch content items for a campaign with product links.
 */
export async function getCampaignContent(
  supabase: any,
  businessId: string,
  campaignId: string,
): Promise<any[]> {
  const { data, error } = await supabase
    .from('marketing_content')
    .select(`
      *,
      marketing_content_products (
        id,
        product_id,
        variant_id
      )
    `)
    .eq('business_id', businessId)
    .eq('campaign_id', campaignId)
    .order('created_at', { ascending: true })

  if (error) {
    throw new ContentStateError(`Failed to fetch content: ${error.message}`)
  }

  return data ?? []
}

// ---------------------------------------------------------------------------
// Audit helper
// ---------------------------------------------------------------------------

async function auditContent(
  supabase: any,
  businessId: string,
  contentId: string,
  action: string,
  userId: string,
): Promise<void> {
  try {
    await supabase.from('audit_logs').insert({
      business_id: businessId,
      user_id: userId,
      action,
      entity_type: 'marketing_content',
      entity_id: contentId,
    })
  } catch {
    logger.error('Failed to audit content action', { action, businessId, contentId })
  }
}
