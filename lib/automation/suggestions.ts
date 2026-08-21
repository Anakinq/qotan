/**
 * Phase 9 — AI-powered automation rule suggestions.
 *
 * Generates draft automation rule suggestions based on business analytics data.
 * Suggestions are never auto-activated — they are presented to the user as
 * editable drafts. Uses temperature ~0.3 for deterministic output.
 */

import { createGateway, type AiGateway } from '@/lib/ai/gateway'
import { getAiModelConfig } from '@/lib/ai/config'
import type { AutomationSuggestion } from './types'
import { validateAutomationSuggestion } from './validation'

// ---------------------------------------------------------------------------
// Analytics context for suggestions
// ---------------------------------------------------------------------------

interface SuggestionContext {
  totalOrders: number
  totalCustomers: number
  totalProducts: number
  lowStockCount: number
  outOfStockCount: number
  activeCampaignCount: number
  averageOrderValue: number
  orderGrowthPercent: number | null
  topProducts: Array<{ name: string; quantity: number; revenue: number }>
  customerSegments: Array<{ segment: string; count: number }>
  recentPaymentFailures: number
}

// ---------------------------------------------------------------------------
// System prompt
// ---------------------------------------------------------------------------

function buildSuggestionPrompt(ctx: SuggestionContext): string {
  const lines: string[] = []
  lines.push('You are an automation advisor for a small business. Based on the business data below, suggest 2-3 practical automation rules that would help the business owner save time or increase revenue.')
  lines.push('')
  lines.push('RULES:')
  lines.push('1. Each suggestion must include: name, description, triggerType, conditions (array), actions (array), and a reason.')
  lines.push('2. Only use these trigger types: customer.created, order.created, order.completed, order.cancelled, payment.succeeded, payment.failed, inventory.low_stock, campaign.published, scheduled_time_reached')
  lines.push('3. Only use these action types: send_message, notify_staff, publish_content')
  lines.push('4. Only use these condition fields: customer.segment, customer.order_count, customer.total_spend, order.total, order.status, order.item_count, payment.status, payment.amount, inventory.quantity, inventory.threshold')
  lines.push('5. Only use these condition operators: equals, not_equals, greater_than, less_than, contains, in')
  lines.push('6. Keep suggestions simple and actionable. One or two conditions per rule maximum.')
  lines.push('7. Return ONLY a JSON array of suggestion objects. No markdown, no explanation.')
  lines.push('')
  lines.push('SUGGESTION FORMAT:')
  lines.push('```json')
  lines.push('[{')
  lines.push('  "name": "Rule name",')
  lines.push('  "description": "What this rule does",')
  lines.push('  "triggerType": "trigger.type",')
  lines.push('  "conditions": [{ "field": "field.path", "operator": "op", "value": "val" }],')
  lines.push('  "actions": [{ "type": "action_type", "params": { "title": "...", "message": "..." } }],')
  lines.push('  "reason": "Why this rule is useful for this business"')
  lines.push('}]')
  lines.push('```')
  lines.push('')
  lines.push('BUSINESS DATA:')
  lines.push(`- Total orders: ${ctx.totalOrders}`)
  lines.push(`- Total customers: ${ctx.totalCustomers}`)
  lines.push(`- Total products: ${ctx.totalProducts}`)
  lines.push(`- Low stock items: ${ctx.lowStockCount}`)
  lines.push(`- Out of stock items: ${ctx.outOfStockCount}`)
  lines.push(`- Active campaigns: ${ctx.activeCampaignCount}`)
  lines.push(`- Average order value: ${ctx.averageOrderValue}`)
  if (ctx.orderGrowthPercent !== null) {
    lines.push(`- Order growth: ${ctx.orderGrowthPercent >= 0 ? '+' : ''}${ctx.orderGrowthPercent.toFixed(1)}%`)
  }
  if (ctx.recentPaymentFailures > 0) {
    lines.push(`- Recent payment failures: ${ctx.recentPaymentFailures}`)
  }
  if (ctx.topProducts.length > 0) {
    lines.push('- Top products:')
    for (const p of ctx.topProducts.slice(0, 5)) {
      lines.push(`  - ${p.name}: ${p.quantity} units, ${p.revenue} revenue`)
    }
  }
  if (ctx.customerSegments.length > 0) {
    lines.push('- Customer segments:')
    for (const s of ctx.customerSegments) {
      lines.push(`  - ${s.segment}: ${s.count} customers`)
    }
  }

  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// Main function
// ---------------------------------------------------------------------------

/**
 * Generate automation rule suggestions based on business data.
 * Returns validated suggestions only; invalid suggestions are silently dropped.
 */
export async function generateAutomationSuggestions(
  supabase: any,
  businessId: string,
): Promise<AutomationSuggestion[]> {
  const provider: AiGateway = createGateway()
  if (!provider.available) return []

  // Gather analytics context
  const ctx = await buildSuggestionContext(supabase, businessId)

  const modelConfig = getAiModelConfig()
  const systemPrompt = buildSuggestionPrompt(ctx)

  const result = await provider.generateResponse({
    model: modelConfig.model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: 'Suggest automation rules for this business.' },
    ],
    temperature: 0.3,
    maxTokens: 2048,
    timeoutMs: modelConfig.timeoutMs,
  })

  // Parse the AI response
  const suggestions = parseSuggestions(result.text)
  return suggestions
}

// ---------------------------------------------------------------------------
// Context gathering
// ---------------------------------------------------------------------------

async function buildSuggestionContext(supabase: any, businessId: string): Promise<SuggestionContext> {
  const [
    ordersResult,
    customersResult,
    productsResult,
    campaignsResult,
    paymentsResult,
  ] = await Promise.all([
    supabase
      .from('orders')
      .select('id, total, created_at')
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })
      .limit(100),
    supabase
      .from('customers')
      .select('id, segment')
      .eq('business_id', businessId),
    supabase
      .from('products')
      .select('id, name, stock_quantity')
      .eq('business_id', businessId),
    supabase
      .from('marketing_campaigns')
      .select('id')
      .eq('business_id', businessId)
      .eq('status', 'active'),
    supabase
      .from('orders')
      .select('id')
      .eq('business_id', businessId)
      .eq('payment_status', 'failed')
      .gte('created_at', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()),
  ])

  const orders = (ordersResult.data ?? []) as Array<{ id: string; total: number; created_at: string }>
  const customers = (customersResult.data ?? []) as Array<{ id: string; segment: string | null }>
  const products = (productsResult.data ?? []) as Array<{ id: string; name: string; stock_quantity: number }>
  const campaigns = (campaignsResult.data ?? []) as Array<{ id: string }>
  const recentFailures = (paymentsResult.data ?? []) as Array<{ id: string }>

  // Compute metrics
  const totalOrders = orders.length
  const totalCustomers = customers.length
  const totalProducts = products.length
  const lowStockCount = products.filter((p) => p.stock_quantity > 0 && p.stock_quantity <= 5).length
  const outOfStockCount = products.filter((p) => p.stock_quantity === 0).length
  const activeCampaignCount = campaigns.length

  const totalRevenue = orders.reduce((sum, o) => sum + (o.total ?? 0), 0)
  const averageOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0

  // Order growth (last 30 days vs previous 30 days)
  const now = Date.now()
  const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000
  const sixtyDaysAgo = now - 60 * 24 * 60 * 60 * 1000
  const recentOrders = orders.filter((o) => new Date(o.created_at).getTime() >= thirtyDaysAgo).length
  const previousOrders = orders.filter((o) => {
    const t = new Date(o.created_at).getTime()
    return t >= sixtyDaysAgo && t < thirtyDaysAgo
  }).length
  const orderGrowthPercent = previousOrders > 0
    ? ((recentOrders - previousOrders) / previousOrders) * 100
    : null

  // Customer segments
  const segmentMap = new Map<string, number>()
  for (const c of customers) {
    const seg = c.segment ?? 'unsegmented'
    segmentMap.set(seg, (segmentMap.get(seg) ?? 0) + 1)
  }
  const customerSegments = Array.from(segmentMap.entries()).map(([segment, count]) => ({ segment, count }))

  return {
    totalOrders,
    totalCustomers,
    totalProducts,
    lowStockCount,
    outOfStockCount,
    activeCampaignCount,
    averageOrderValue,
    orderGrowthPercent,
    topProducts: [], // Simplified — could query order_items for real data
    customerSegments,
    recentPaymentFailures: recentFailures.length,
  }
}

// ---------------------------------------------------------------------------
// Response parsing
// ---------------------------------------------------------------------------

function parseSuggestions(text: string): AutomationSuggestion[] {
  // Extract JSON from the response (may be wrapped in markdown code blocks)
  const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/) ?? text.match(/(\[[\s\S]*\])/)
  if (!jsonMatch) return []

  try {
    const raw = JSON.parse(jsonMatch[1].trim())
    if (!Array.isArray(raw)) return []

    const suggestions: AutomationSuggestion[] = []
    for (const item of raw) {
      const validated = validateAutomationSuggestion(item)
      if (validated.ok) {
        suggestions.push({
          name: validated.data.name,
          description: validated.data.description || '',
          triggerType: validated.data.triggerType as AutomationSuggestion['triggerType'],
          conditions: validated.data.conditions as AutomationSuggestion['conditions'],
          actions: validated.data.actions as AutomationSuggestion['actions'],
          reason: (item as any).reason ?? '',
        })
      }
    }
    return suggestions
  } catch {
    return []
  }
}
