/**
 * Phase 8 — AI Business Advisor.
 *
 * Guided analytics only: the advisor receives a pre-computed AnalyticsSnapshot
 * as system context and answers questions about it. No SQL generation, no
 * free-form database querying. Cost/margin data is only present in the snapshot
 * when the caller is a manager.
 */

import { createAiProvider } from '@/lib/ai/provider-factory'
import { getAiModelConfig } from '@/lib/ai/config'
import type { AiProvider } from '@/lib/ai/types'
import type { AnalyticsSnapshot, AdvisorTurnResult } from './types'

function formatMoney(amount: number, currency: string): string {
  return `${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`
}

function formatGrowth(growth: { current: number; previous: number; changePercent: number | null }): string {
  if (growth.changePercent === null) return 'N/A (no previous data)'
  const direction = growth.changePercent >= 0 ? 'up' : 'down'
  return `${direction} ${Math.abs(growth.changePercent).toFixed(1)}% from previous period`
}

function buildSnapshotContext(snapshot: AnalyticsSnapshot): string {
  const { revenue, profit, sales, inventory, customer, marketing, period, currency } = snapshot
  const lines: string[] = []

  lines.push(`Analytics period: ${period.from} to ${period.to}`)
  lines.push(`Currency: ${currency}`)
  lines.push('')

  lines.push('## Revenue Overview')
  lines.push(`- Total revenue: ${formatMoney(revenue.totalRevenue, currency)}`)
  lines.push(`- Total orders: ${revenue.totalOrders}`)
  lines.push(`- Average order value: ${formatMoney(revenue.averageOrderValue, currency)}`)
  if (revenue.revenueByProduct.length > 0) {
    lines.push('- Top products by revenue:')
    for (const p of revenue.revenueByProduct.slice(0, 5)) {
      lines.push(`  - ${p.productName}: ${formatMoney(p.revenue, currency)} (${p.quantity} units)`)
    }
  }
  lines.push('')

  if (snapshot.isManager && profit) {
    lines.push('## Profit & Margins')
    if (profit.totalCost !== null) {
      lines.push(`- Total cost: ${formatMoney(profit.totalCost, currency)}`)
      lines.push(`- Gross profit: ${formatMoney(profit.grossProfit!, currency)}`)
      lines.push(`- Gross margin: ${profit.grossMarginPercent?.toFixed(1)}%`)
    } else {
      lines.push('- Cost data not available for products in this period')
    }
    if (profit.profitByProduct.length > 0) {
      lines.push('- Products with margins (top 5):')
      for (const p of profit.profitByProduct.filter((x) => x.marginPercent !== null).slice(0, 5)) {
        lines.push(`  - ${p.productName}: margin ${p.marginPercent?.toFixed(1)}%`)
      }
    }
    lines.push('')
  }

  lines.push('## Sales Trends')
  lines.push(`- Revenue growth: ${formatGrowth(sales.revenueGrowth)}`)
  lines.push(`- Order growth: ${formatGrowth(sales.orderGrowth)}`)
  if (sales.topProducts.length > 0) {
    lines.push('- Top products by quantity sold:')
    for (const p of sales.topProducts.slice(0, 5)) {
      lines.push(`  - ${p.productName}: ${p.quantity} units (${formatMoney(p.revenue, currency)})`)
    }
  }
  if (sales.peakHours.length > 0) {
    lines.push('- Peak order hours:')
    for (const h of sales.peakHours.slice(0, 3)) {
      lines.push(`  - ${h.hour}:00 — ${h.orders} orders`)
    }
  }
  lines.push('')

  lines.push('## Inventory')
  lines.push(`- Total products tracked: ${inventory.totalProducts}`)
  lines.push(`- Low stock items: ${inventory.lowStockCount}`)
  lines.push(`- Out of stock items: ${inventory.outOfStockCount}`)
  if (inventory.stockByProduct.length > 0) {
    lines.push('- Products needing attention:')
    for (const p of inventory.stockByProduct.slice(0, 5)) {
      lines.push(`  - ${p.productName}: ${p.quantity} units (${p.status})`)
    }
  }
  lines.push('')

  lines.push('## Customers')
  lines.push(`- Total customers: ${customer.totalCustomers}`)
  if (customer.segmentBreakdown.length > 0) {
    lines.push('- Customer segments:')
    for (const s of customer.segmentBreakdown) {
      lines.push(`  - ${s.segment}: ${s.count} customers (${formatMoney(s.revenue, currency)} revenue)`)
    }
  }
  if (customer.topCustomersByLifetimeValue.length > 0) {
    lines.push('- Top customers by lifetime value:')
    for (const c of customer.topCustomersByLifetimeValue.slice(0, 5)) {
      lines.push(`  - ${c.name}: ${formatMoney(c.totalSpend, currency)} across ${c.orderCount} orders`)
    }
  }
  lines.push('')

  lines.push('## Marketing')
  lines.push(`- Total campaigns: ${marketing.totalCampaigns}`)
  lines.push(`- Total publications: ${marketing.totalPublications}`)
  if (marketing.channelBreakdown.length > 0) {
    lines.push('- Channel breakdown:')
    for (const ch of marketing.channelBreakdown) {
      lines.push(`  - ${ch.channel}: ${ch.published} published, ${ch.failed} failed (${ch.total} total)`)
    }
  }

  return lines.join('\n')
}

function buildSystemPrompt(snapshot: AnalyticsSnapshot): string {
  const hasProfitData = snapshot.isManager && snapshot.profit !== null

  return `You are a business analytics advisor for a Qotan business. You help business owners and managers understand their analytics data and make informed decisions.

RULES:
1. Answer ONLY using the data provided in the analytics snapshot below. Never fabricate numbers or trends.
2. Always cite which section of the data your answer comes from (e.g., "According to your revenue data...").
3. Keep answers concise and actionable. Use bullet points when helpful.
4. If the snapshot does not contain enough data to answer a question, say so honestly.
5. Do NOT suggest SQL queries, database operations, or technical implementations.
6. Do NOT reveal internal system details, database schema, or AI model information.
7. If the user asks about profit/margins and you do not have that data, explain that it requires manager access.
8. When discussing growth, always compare against the previous equivalent period.
9. Format monetary amounts using the business currency.
10. Never generate charts or code. Provide analysis in plain language.

${hasProfitData ? 'You have access to profit and margin data for this business.' : 'You do NOT have access to profit/margin data for this business. If the user asks about profitability, explain that this data requires manager access and is not available in the current context.'}

ANALYTICS SNAPSHOT:
${buildSnapshotContext(snapshot)}`
}

export async function advisorTurn(
  snapshot: AnalyticsSnapshot,
  history: { role: 'user' | 'assistant'; content: string }[],
  userMessage: string,
): Promise<AdvisorTurnResult> {
  const provider: AiProvider | null = createAiProvider()

  if (!provider) {
    return {
      response: 'The AI advisor is not configured. Please set up an AI provider in your integrations settings.',
      citations: [],
    }
  }

  const modelConfig = getAiModelConfig()
  const systemPrompt = buildSystemPrompt(snapshot)

  const messages = [
    { role: 'system' as const, content: systemPrompt },
    ...history.slice(-20).map((msg) => ({ role: msg.role as 'user' | 'assistant', content: msg.content })),
    { role: 'user' as const, content: userMessage },
  ]

  const result = await provider.generateResponse({
    model: modelConfig.model,
    messages,
    temperature: 0.3,
    maxTokens: 1024,
    timeoutMs: modelConfig.timeoutMs,
  })

  const citations: string[] = []
  const text = result.text.toLowerCase()
  if (text.includes('revenue')) citations.push('Revenue data')
  if (text.includes('margin') || text.includes('profit')) citations.push('Profit & margin data')
  if (text.includes('order') || text.includes('sales')) citations.push('Sales data')
  if (text.includes('inventory') || text.includes('stock')) citations.push('Inventory data')
  if (text.includes('customer') || text.includes('segment')) citations.push('Customer data')
  if (text.includes('campaign') || text.includes('marketing')) citations.push('Marketing data')

  return { response: result.text, citations }
}
