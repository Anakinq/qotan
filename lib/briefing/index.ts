/**
 * Daily briefing generation (Phase 4.2).
 *
 * Computes yesterday's business metrics and provides one suggested action
 * using deterministic logic. AI-powered advisor integration is deferred
 * until the analytics snapshot API is wired.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { isBusinessAvailable } from '@/lib/auth/tenant'
import { logger } from '@/lib/logger'
import { enqueueOperatorChannelOutbound } from '@/lib/channels/outbound/queue'
import { resolveConversation } from '@/lib/channels/conversation'

export interface BriefingInput {
  businessId: string
  periodStart: Date
  periodEnd: Date
}

export interface BriefingData {
  ordersCount: number
  revenueNgn: number
  newCustomers: number
  unansweredConversations: number
  handedOverConversations: number
  lowStockProducts: number
  failedOutboundMessages: number
  suggestedAction: string
  suggestedActionSource: 'ai' | 'deterministic'
}

/** Generate a briefing for a business for the given period. */
export async function generateBriefing(
  admin: SupabaseClient,
  input: BriefingInput,
): Promise<BriefingData> {
  const { businessId, periodStart, periodEnd } = input

  // 1. Core business metrics (orders, revenue, new customers)
  const [{ count: ordersCount }, { data: orders }, { count: newCustomers }] = await Promise.all([
    admin
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', businessId)
      .gte('created_at', periodStart.toISOString())
      .lt('created_at', periodEnd.toISOString()),
    admin
      .from('orders')
      .select('total')
      .eq('business_id', businessId)
      .gte('created_at', periodStart.toISOString())
      .lt('created_at', periodEnd.toISOString())
      .in('status', ['confirmed', 'processing', 'ready', 'completed']),
    admin
      .from('customers')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', businessId)
      .gte('created_at', periodStart.toISOString())
      .lt('created_at', periodEnd.toISOString()),
  ])

  const revenueNgn = (orders ?? []).reduce((acc: number, r: { total?: number | null }) => acc + Number(r.total ?? 0), 0)

  // 2. Conversation metrics (unanswered, handed over)
  const [{ count: unansweredConv }, { count: handedOverConv }] = await Promise.all([
    admin
      .from('ai_conversations')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', businessId)
      .eq('status', 'open')
      .lt('updated_at', new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString()),
    admin
      .from('ai_conversations')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', businessId)
      .eq('status', 'escalated')
      .gte('updated_at', periodStart.toISOString())
      .lt('updated_at', periodEnd.toISOString()),
  ])

  // 3. Low stock products
  const { count: lowStockProducts } = await admin
    .from('inventory')
    .select('id', { count: 'exact', head: true })
    .eq('business_id', businessId)
    .lt('quantity', 10)

  // 4. Failed outbound messages (last 24h)
  const { count: failedOutbound } = await admin
    .from('channel_outbound_messages')
    .select('id', { count: 'exact', head: true })
    .eq('business_id', businessId)
    .eq('status', 'failed')
    .gte('created_at', periodStart.toISOString())
    .lt('created_at', periodEnd.toISOString())

  // 5. Suggested action (deterministic for now; AI advisor integration deferred)
  const suggestedAction = deterministicSuggestedAction({
    ordersCount: ordersCount ?? 0,
    revenueNgn,
    newCustomers: newCustomers ?? 0,
    unansweredConversations: unansweredConv ?? 0,
    handedOverConversations: handedOverConv ?? 0,
    lowStockProducts: lowStockProducts ?? 0,
    failedOutboundMessages: failedOutbound ?? 0,
  })

  return {
    ordersCount: ordersCount ?? 0,
    revenueNgn,
    newCustomers: newCustomers ?? 0,
    unansweredConversations: unansweredConv ?? 0,
    handedOverConversations: handedOverConv ?? 0,
    lowStockProducts: lowStockProducts ?? 0,
    failedOutboundMessages: failedOutbound ?? 0,
    suggestedAction,
    suggestedActionSource: 'deterministic',
  }
}

interface DeterministicInput {
  ordersCount: number
  revenueNgn: number
  newCustomers: number
  unansweredConversations: number
  handedOverConversations: number
  lowStockProducts: number
  failedOutboundMessages: number
}

/** Deterministic suggested action — single, specific, actionable. */
function deterministicSuggestedAction(input: DeterministicInput): string {
  const { unansweredConversations, handedOverConversations, lowStockProducts, failedOutboundMessages, newCustomers, ordersCount, revenueNgn } = input

  if (unansweredConversations > 0) {
    return `You have ${unansweredConversations} unanswered conversation${unansweredConversations > 1 ? 's' : ''} older than 4 hours. Reply or hand over to avoid losing customers.`
  }
  if (handedOverConversations > 0) {
    return `${handedOverConversations} conversation${handedOverConversations > 1 ? 's were' : ' was'} handed over yesterday. Review them to ensure resolution.`
  }
  if (lowStockProducts > 0) {
    return `${lowStockProducts} product${lowStockProducts > 1 ? 's are' : ' is'} below 10 units. Restock to avoid stockouts.`
  }
  if (failedOutboundMessages > 0) {
    return `${failedOutboundMessages} outbound message${failedOutboundMessages > 1 ? 's failed' : ' failed'} yesterday. Check channel connections and retry.`
  }
  if (newCustomers === 0 && ordersCount === 0) {
    return 'No new customers or orders yesterday. Consider a promotion or outreach to re-engage.'
  }
  if (ordersCount > 0) {
    return `Great day — ${ordersCount} order${ordersCount > 1 ? 's' : ''} (₦${revenueNgn.toLocaleString()}). Follow up with new customers for reviews.`
  }
  return 'Business is quiet. Consider a marketing push or new product launch.'
}

/** Persist the briefing to the database. */
export async function persistBriefing(
  admin: SupabaseClient,
  businessId: string,
  data: BriefingData,
  periodStart: Date,
  periodEnd: Date,
): Promise<void> {
  const { error } = await admin.from('briefings').insert({
    business_id: businessId,
    period_start: periodStart.toISOString(),
    period_end: periodEnd.toISOString(),
    orders_count: data.ordersCount,
    revenue_ngn: data.revenueNgn,
    new_customers: data.newCustomers,
    unanswered_conversations: data.unansweredConversations,
    handed_over_conversations: data.handedOverConversations,
    low_stock_products: data.lowStockProducts,
    failed_outbound_messages: data.failedOutboundMessages,
    suggested_action: data.suggestedAction,
    suggested_action_source: data.suggestedActionSource,
    metadata: {},
  })

  if (error) {
    logger.error('Briefing persist failed', { businessId, error: error.message })
  }
}

/** Generate and persist briefing for a single business, then deliver to owner's linked chat. */
export async function runBriefingForBusiness(businessId: string): Promise<void> {
  const admin = createAdminSupabaseClient()
  if (!(await isBusinessAvailable(admin, businessId))) return
  const now = new Date()
  const periodEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const periodStart = new Date(periodEnd.getTime() - 24 * 60 * 60 * 1000)

  try {
    const data = await generateBriefing(admin, { businessId, periodStart, periodEnd })
    await persistBriefing(admin, businessId, data, periodStart, periodEnd)
    logger.info('Daily briefing generated', { businessId, ...data })

    // Deliver briefing to owner's linked chat (idempotent per business per day)
    await deliverBriefingToOwner(admin, businessId, data)
  } catch (error) {
    logger.error('Daily briefing generation failed', { businessId, error: error instanceof Error ? error.message : 'unknown' })
  }
}

/** Deliver the briefing to the owner's linked chat via outbound queue. Idempotent per business per day. */
async function deliverBriefingToOwner(admin: SupabaseClient, businessId: string, data: BriefingData): Promise<void> {
  try {
    // Find active owner chat link for this business
    const { data: link } = await admin
      .from('owner_chat_links')
      .select('id, channel, channel_connection_id, channel_identity_id, owner_user_id, external_user_id')
      .eq('business_id', businessId)
      .is('revoked_at', null)
      .not('linked_at', 'is', null)
      .maybeSingle()

    if (!link) {
      logger.debug('No active owner chat link for business', { businessId })
      return
    }

    // Resolve or create conversation for this owner's channel identity
    const conversation = await resolveConversation(admin, businessId, link.channel, link.channel_identity_id, null)

    // Format briefing as a message
    const briefingText = formatBriefingMessage(data)

    // Enqueue the briefing via outbound queue (idempotent per business per day)
    const today = new Date().toISOString().split('T')[0]
    const clientMessageId = `briefing-${businessId}-${today}`

    const result = await enqueueOperatorChannelOutbound(admin, {
      businessId,
      channelConnectionId: link.channel_connection_id,
      channel: link.channel,
      channelIdentityId: link.channel_identity_id,
      conversationId: conversation.conversationId,
      clientMessageId,
      messageType: 'text',
      text: briefingText,
    })

    if (result.status === 'queued') {
      logger.info('Briefing delivered to owner chat', { businessId, linkId: link.id, outboundMessageId: result.outboundMessageId })
    } else if (result.status === 'duplicate') {
      logger.info('Briefing already delivered today', { businessId, linkId: link.id })
    }
  } catch (error) {
    logger.error('Failed to deliver briefing to owner chat', { businessId, error: error instanceof Error ? error.message : 'unknown' })
  }
}

/** Format the briefing data as a human-readable message. */
function formatBriefingMessage(data: BriefingData): string {
  const lines = [
    '📊 *Daily Briefing*',
    `Revenue: ₦${data.revenueNgn.toLocaleString()} · Orders: ${data.ordersCount}`,
    `New Customers: ${data.newCustomers} · Unanswered: ${data.unansweredConversations} · Low Stock: ${data.lowStockProducts}`,
    '',
    `💡 *Suggested Action:* ${data.suggestedAction}`,
  ]
  return lines.join('\n')
}

/** Cron entry point — generates briefings for all businesses with briefing_enabled=true. */
export async function runDailyBriefingCron(): Promise<void> {
  const admin = createAdminSupabaseClient()
  const { data: businesses } = await admin
    .from('businesses')
    .select('id')
    .eq('briefing_enabled', true)
    .is('deleted_at', null)

  if (!businesses || businesses.length === 0) {
    logger.info('Daily briefing cron: no businesses with briefing_enabled')
    return
  }

  const batchSize = 10
  for (let i = 0; i < businesses.length; i += batchSize) {
    const batch = businesses.slice(i, i + batchSize)
    await Promise.all(batch.map((b) => runBriefingForBusiness(b.id)))
  }
}

/** Hourly cron entry point — generates briefings for businesses whose briefing_time matches the current UTC hour. */
export async function runHourlyBriefingCron(): Promise<void> {
  const admin = createAdminSupabaseClient()
  const now = new Date()
  const currentUtcHour = now.getUTCHours()

  // Fetch businesses with briefing_enabled and their briefing_time
  const { data: businesses } = await admin
    .from('businesses')
    .select('id, briefing_time')
    .eq('briefing_enabled', true)
    .is('deleted_at', null)

  if (!businesses || businesses.length === 0) {
    logger.info('Hourly briefing cron: no businesses with briefing_enabled')
    return
  }

  // Filter businesses whose briefing_time matches current UTC hour
  // Default timezone is Africa/Lagos (UTC+1)
  const matchingBusinesses = businesses.filter((b) => {
    const briefingTime = b.briefing_time ? b.briefing_time.toString() : '07:00:00'
    const [hour] = briefingTime.split(':').map(Number)
    // Convert business local hour to UTC: Africa/Lagos is UTC+1
    // So if business wants 7:00 AM local (UTC+1), that's 6:00 UTC
    const utcHour = (hour - 1 + 24) % 24
    return utcHour === currentUtcHour
  })

  if (matchingBusinesses.length === 0) {
    logger.info('Hourly briefing cron: no businesses matching current hour', { currentUtcHour })
    return
  }

  const batchSize = 10
  for (let i = 0; i < matchingBusinesses.length; i += batchSize) {
    const batch = matchingBusinesses.slice(i, i + batchSize)
    await Promise.all(batch.map((b) => runBriefingForBusiness(b.id)))
  }
}