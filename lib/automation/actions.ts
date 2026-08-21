/**
 * Phase 9 — Automation action executor.
 *
 * Executes the three action types against existing infrastructure:
 *   1. publish_content  → marketing publication pipeline (enqueuePublication)
 *   2. send_message     → automation_notifications table (staff notifications)
 *   3. notify_staff     → automation_notifications table (internal alerts)
 *
 * Pure side-effect executor. No condition evaluation, no idempotency check.
 * Each action returns an ActionResultRecord for the run's action_results array.
 *
 * Loop prevention: the caller MUST set execution_depth < MAX_EXECUTION_DEPTH
 * and mark originated_rule_ids before invoking. This module does not check.
 */

import type {
  AutomationAction,
  AutomationActionType,
  ActionResultRecord,
  TriggerType,
} from './types'
import { MAX_EXECUTION_DEPTH } from './constants'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ActionContext {
  supabase: any
  businessId: string
  ruleId: string
  runId: string
  entityType?: string | null
  entityId?: string | null
  context: Record<string, unknown>
  executionDepth: number
  originatedRuleIds: string[]
  triggerType: TriggerType
}

interface PublishContentParams {
  contentId: string
  channel?: string
  campaignId?: string
}

interface SendMessageParams {
  title: string
  message: string
}

interface NotifyStaffParams {
  title: string
  message: string
  recipientProfileId?: string
}

// ---------------------------------------------------------------------------
// Template resolution
// ---------------------------------------------------------------------------

function resolveTemplate(template: string, context: Record<string, unknown>): string {
  return template.replace(/\{\{([^}]+)\}\}/g, (_match, rawPath: string) => {
    const path = rawPath.trim()
    if (!path) return ''
    const segments = path.split('.')
    const forbidden = new Set(['__proto__', 'constructor', 'prototype'])
    if (segments.some((s: string) => forbidden.has(s))) return ''
    let current: unknown = context
    for (const seg of segments) {
      if (current === null || current === undefined || typeof current !== 'object') return ''
      current = (current as Record<string, unknown>)[seg]
    }
    return current == null ? '' : String(current)
  })
}

// ---------------------------------------------------------------------------
// Action: publish_content
// ---------------------------------------------------------------------------

async function executePublishContent(
  ctx: ActionContext,
  params: PublishContentParams,
): Promise<ActionResultRecord> {
  const { enqueuePublication } = await import('@/lib/marketing/publishing')

  const contentId = params.contentId
  if (!contentId) {
    return { action_type: 'publish_content', status: 'failed', error: { code: 'MISSING_CONTENT_ID', message: 'contentId is required.' } }
  }

  const content = await ctx.supabase
    .from('marketing_content')
    .select('id, status')
    .eq('business_id', ctx.businessId)
    .eq('id', contentId)
    .maybeSingle()

  if (content.error) {
    return { action_type: 'publish_content', status: 'failed', error: { code: 'CONTENT_LOOKUP_FAILED', message: `Content lookup failed: ${content.error.message}` } }
  }
  if (!content.data) {
    return { action_type: 'publish_content', status: 'failed', error: { code: 'CONTENT_NOT_FOUND', message: `Content ${contentId} not found for this business.` } }
  }
  if (content.data.status !== 'approved') {
    return { action_type: 'publish_content', status: 'failed', error: { code: 'CONTENT_NOT_APPROVED', message: `Content ${contentId} must be approved (current: ${content.data.status}).` } }
  }

  let campaignId = params.campaignId
  if (!campaignId) {
    const campaign = await ctx.supabase
      .from('marketing_campaigns')
      .select('id')
      .eq('business_id', ctx.businessId)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (campaign.error || !campaign.data) {
      return { action_type: 'publish_content', status: 'failed', error: { code: 'NO_ACTIVE_CAMPAIGN', message: 'No active campaign found. Specify a campaignId or create a campaign first.' } }
    }
    campaignId = campaign.data.id
  }

  let channel: string | null = params.channel ?? null
  let channelConnectionId: string | null = null
  if (channel) {
    const conn = await ctx.supabase
      .from('channel_connections')
      .select('id')
      .eq('business_id', ctx.businessId)
      .eq('channel', channel)
      .eq('enabled', true)
      .eq('status', 'connected')
      .limit(1)
      .maybeSingle()

    if (conn.error || !conn.data) {
      return { action_type: 'publish_content', status: 'failed', error: { code: 'NO_CHANNEL_CONNECTION', message: `No enabled ${channel} connection found.` } }
    }
    channelConnectionId = conn.data.id
  }

  try {
    const idempotencyKey = `auto-${ctx.runId}-${contentId}-${Date.now()}`
    const publicationId = await enqueuePublication(
      ctx.supabase,
      ctx.businessId,
      contentId,
      campaignId!,
      channel as any,
      channelConnectionId,
      idempotencyKey,
    )
    return {
      action_type: 'publish_content',
      status: 'succeeded',
      result: { publicationId, contentId, campaignId, channel },
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown publish_content error'
    return { action_type: 'publish_content', status: 'failed', error: { code: 'PUBLISH_FAILED', message } }
  }
}

// ---------------------------------------------------------------------------
// Action: send_message
// ---------------------------------------------------------------------------

async function executeSendMessage(
  ctx: ActionContext,
  params: SendMessageParams,
): Promise<ActionResultRecord> {
  const title = resolveTemplate(params.title, ctx.context)
  const message = resolveTemplate(params.message, ctx.context)

  if (!title || !message) {
    return { action_type: 'send_message', status: 'failed', error: { code: 'EMPTY_TEMPLATE', message: 'title and message must resolve to non-empty strings.' } }
  }

  const { error } = await ctx.supabase
    .from('automation_notifications')
    .insert({
      business_id: ctx.businessId,
      rule_id: ctx.ruleId,
      run_id: ctx.runId,
      title,
      message,
      read: false,
    })

  if (error) {
    return { action_type: 'send_message', status: 'failed', error: { code: 'INSERT_FAILED', message: `Failed to insert notification: ${error.message}` } }
  }

  return {
    action_type: 'send_message',
    status: 'succeeded',
    result: { title, message },
  }
}

// ---------------------------------------------------------------------------
// Action: notify_staff
// ---------------------------------------------------------------------------

async function executeNotifyStaff(
  ctx: ActionContext,
  params: NotifyStaffParams,
): Promise<ActionResultRecord> {
  const title = resolveTemplate(params.title, ctx.context)
  const message = resolveTemplate(params.message, ctx.context)

  if (!title || !message) {
    return { action_type: 'notify_staff', status: 'failed', error: { code: 'EMPTY_TEMPLATE', message: 'title and message must resolve to non-empty strings.' } }
  }

  const { error } = await ctx.supabase
    .from('automation_notifications')
    .insert({
      business_id: ctx.businessId,
      rule_id: ctx.ruleId,
      run_id: ctx.runId,
      title: `[STAFF] ${title}`,
      message,
      read: false,
    })

  if (error) {
    return { action_type: 'notify_staff', status: 'failed', error: { code: 'INSERT_FAILED', message: `Failed to insert staff notification: ${error.message}` } }
  }

  return {
    action_type: 'notify_staff',
    status: 'succeeded',
    result: { title, message, recipientProfileId: params.recipientProfileId ?? null },
  }
}

// ---------------------------------------------------------------------------
// Main executor
// ---------------------------------------------------------------------------

export async function executeActions(
  ctx: ActionContext,
  actions: AutomationAction[],
): Promise<ActionResultRecord[]> {
  if (actions.length === 0) return []

  if (ctx.executionDepth >= MAX_EXECUTION_DEPTH) {
    return actions.map((a) => ({
      action_type: a.type,
      status: 'failed' as const,
      error: { code: 'DEPTH_EXCEEDED', message: `Maximum automation depth (${MAX_EXECUTION_DEPTH}) exceeded.` },
    }))
  }

  const results: ActionResultRecord[] = []

  for (const action of actions) {
    try {
      let result: ActionResultRecord
      switch (action.type) {
        case 'publish_content':
          result = await executePublishContent(ctx, action.params as unknown as PublishContentParams)
          break
        case 'send_message':
          result = await executeSendMessage(ctx, action.params as unknown as SendMessageParams)
          break
        case 'notify_staff':
          result = await executeNotifyStaff(ctx, action.params as unknown as NotifyStaffParams)
          break
        default:
          result = {
            action_type: (action as AutomationAction).type,
            status: 'failed',
            error: { code: 'UNKNOWN_ACTION', message: `Unknown action type: ${(action as AutomationAction).type}` },
          }
      }
      results.push(result)
    } catch (error) {
      results.push({
        action_type: action.type,
        status: 'failed',
        error: { code: 'UNEXPECTED_ERROR', message: error instanceof Error ? error.message : 'Unexpected action execution error.' },
      })
    }
  }

  return results
}
