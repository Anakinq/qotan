/**
 * Phase 8 — Core analytics computation engine.
 *
 * Pure functions over pre-fetched data. No AI, no HTTP, no DB queries.
 * Cost/margin data is only included when the caller is a manager (owner/admin).
 */

import { deriveMargin } from '@/lib/products/margin'
import { computeCustomerIntelligence, type OrderInput } from '@/lib/customers/intelligence'
import { segmentCustomer } from '@/lib/customers/segmentation'
import type {
  AnalyticsSnapshot,
  RevenueMetrics,
  RevenueByPeriod,
  RevenueByProduct,
  ProfitMetrics,
  ProfitByProduct,
  SalesTrends,
  OrderVolumeByPeriod,
  TopProduct,
  PeakHour,
  GrowthRate,
  InventoryAnalytics,
  StockByProduct,
  CustomerAnalytics,
  NewCustomersByPeriod,
  CustomerLifetimeValue,
  SegmentBreakdown,
  MarketingPerformance,
  ChannelPerformance,
  CampaignPerformance,
  PeriodRange,
} from './types'
import { generatePeriodIntervals, getPreviousPeriod } from './period'

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function sum(arr: number[]): number {
  return arr.reduce((a, b) => a + b, 0)
}

// ---------------------------------------------------------------------------
// Revenue
// ---------------------------------------------------------------------------

export function computeRevenueMetrics(
  orders: { id: string; status: string; total: number; currency: string; created_at: string }[],
  orderItems: { order_id: string; product_id: string | null; product_name: string; unit_price: number; quantity: number; subtotal: number }[],
  products: { id: string; name: string }[],
  period: PeriodRange,
  currency: string = 'NGN',
): RevenueMetrics {
  const counted = orders.filter((o) => o.status !== 'cancelled')
  const totalRevenue = round2(sum(counted.map((o) => o.total)))
  const totalOrders = counted.length
  const averageOrderValue = totalOrders > 0 ? round2(totalRevenue / totalOrders) : 0

  const intervals = generatePeriodIntervals(period)

  const revenueByPeriod: RevenueByPeriod[] = intervals.map((interval) => {
    const periodOrders = counted.filter((o) => {
      const d = o.created_at.slice(0, 10)
      return d >= interval.from && d <= interval.to
    })
    return {
      period: interval.label,
      revenue: round2(sum(periodOrders.map((o) => o.total))),
      orders: periodOrders.length,
    }
  })

  const productMap = new Map(products.map((p) => [p.id, p.name]))
  const revenueByProductMap = new Map<string, { revenue: number; quantity: number }>()

  for (const item of orderItems) {
    const order = counted.find((o) => o.id === item.order_id)
    if (!order) continue
    const key = item.product_id ?? `__unknown__:${item.product_name}`
    const existing = revenueByProductMap.get(key) ?? { revenue: 0, quantity: 0 }
    existing.revenue += item.subtotal
    existing.quantity += item.quantity
    revenueByProductMap.set(key, existing)
  }

  const revenueByProduct: RevenueByProduct[] = [...revenueByProductMap.entries()]
    .map(([key, data]) => ({
      productId: key,
      productName: key.startsWith('__unknown__:') ? key.slice(11) : (productMap.get(key) ?? key),
      revenue: round2(data.revenue),
      quantity: data.quantity,
    }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 20)

  return { totalRevenue, totalOrders, averageOrderValue, revenueByPeriod, revenueByProduct, currency }
}

// ---------------------------------------------------------------------------
// Profit (manager-only)
// ---------------------------------------------------------------------------

export function computeProfitMetrics(
  orders: { id: string; status: string; total: number; currency: string }[],
  orderItems: { order_id: string; product_id: string | null; product_name: string; unit_price: number; quantity: number; subtotal: number }[],
  products: { id: string; name: string; price: number; cost_price: number | null }[],
  variants: { id: string; product_id: string; price: number | null; cost_price: number | null }[],
): ProfitMetrics | null {
  const counted = orders.filter((o) => o.status !== 'cancelled')
  const totalRevenue = round2(sum(counted.map((o) => o.total)))

  const productMap = new Map(products.map((p) => [p.id, p]))
  const variantMap = new Map(variants.map((v) => [v.id, v]))

  const profitByProductMap = new Map<string, { revenue: number; cost: number | null; productName: string; quantity: number }>()

  for (const item of orderItems) {
    const countedOrder = counted.find((o) => o.id === item.order_id)
    if (!countedOrder) continue
    const key = item.product_id ?? `__unknown__:${item.product_name}`
    const existing = profitByProductMap.get(key) ?? { revenue: 0, cost: null, productName: key.startsWith('__unknown__:') ? key.slice(11) : item.product_name, quantity: 0 }

    existing.revenue += item.subtotal
    existing.quantity += item.quantity

    if (item.product_id) {
      const product = productMap.get(item.product_id)
      if (product) {
        const variant = variantMap.get(item.product_id)
        const variantCost = variant?.cost_price ?? null
        const variantPrice = variant?.price ?? null
        const effectivePrice = variantPrice !== null ? variantPrice : product.price
        const margin = deriveMargin(variantCost ?? product.cost_price, effectivePrice)

        if (margin.costPrice !== null) {
          const itemCost = margin.costPrice * item.quantity
          existing.cost = (existing.cost ?? 0) + itemCost
          existing.productName = product.name
        }
      }
    }

    profitByProductMap.set(key, existing)
  }

  const profitByProduct: ProfitByProduct[] = [...profitByProductMap.entries()]
    .map(([key, data]) => {
      const product = key.startsWith('__unknown__') ? null : productMap.get(key)
      const variant = key.startsWith('__unknown__') ? null : variantMap.get(key)
      const variantCost = variant?.cost_price ?? null
      const variantPrice = variant?.price ?? null
      const effectivePrice = variantPrice !== null ? variantPrice : (product?.price ?? 0)
      const margin = deriveMargin(variantCost ?? product?.cost_price ?? null, effectivePrice)

      return {
        productId: key,
        productName: data.productName,
        revenue: round2(data.revenue),
        cost: data.cost !== null ? round2(data.cost) : null,
        margin: margin.grossMarginAmount !== null ? round2(margin.grossMarginAmount * data.quantity) : null,
        marginPercent: margin.grossMarginPct,
      }
    })
    .sort((a, b) => (b.margin ?? 0) - (a.margin ?? 0))

  const totalCostEntries = profitByProduct.filter((p) => p.cost !== null)
  const totalCost = totalCostEntries.length > 0 ? round2(sum(totalCostEntries.map((p) => p.cost!))) : null
  const grossProfit = totalCost !== null ? round2(totalRevenue - totalCost) : null
  const grossMarginPercent = totalRevenue > 0 && grossProfit !== null ? round2((grossProfit / totalRevenue) * 100) : null

  return { totalCost, totalRevenue, grossProfit, grossMarginPercent, profitByProduct }
}

// ---------------------------------------------------------------------------
// Sales Trends
// ---------------------------------------------------------------------------

export function computeSalesTrends(
  orders: { id: string; status: string; total: number; currency: string; created_at: string }[],
  orderItems: { order_id: string; product_name: string; quantity: number; subtotal: number }[],
  products: { id: string; name: string }[],
  period: PeriodRange,
): SalesTrends {
  const counted = orders.filter((o) => o.status !== 'cancelled')
  const intervals = generatePeriodIntervals(period)

  const orderVolumeByPeriod: OrderVolumeByPeriod[] = intervals.map((interval) => {
    const periodOrders = counted.filter((o) => {
      const d = o.created_at.slice(0, 10)
      return d >= interval.from && d <= interval.to
    })
    return { period: interval.label, count: periodOrders.length }
  })

  const productSalesMap = new Map<string, { quantity: number; revenue: number; productName: string }>()

  for (const item of orderItems) {
    const countedOrder = counted.find((o) => o.id === item.order_id)
    if (!countedOrder) continue
    const existing = productSalesMap.get(item.product_name) ?? { quantity: 0, revenue: 0, productName: item.product_name }
    existing.quantity += item.quantity
    existing.revenue += item.subtotal
    productSalesMap.set(item.product_name, existing)
  }

  const topProducts: TopProduct[] = [...productSalesMap.values()]
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, 10)
    .map((p) => ({ productName: p.productName, quantity: p.quantity, revenue: round2(p.revenue) }))

  const hourCounts = new Map<number, number>()
  for (const order of counted) {
    const hour = new Date(order.created_at).getUTCHours()
    hourCounts.set(hour, (hourCounts.get(hour) ?? 0) + 1)
  }

  const peakHours: PeakHour[] = [...hourCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([hour, orders]) => ({ hour, orders }))

  const currentPeriodOrders = counted.filter((o) => {
    const d = o.created_at.slice(0, 10)
    return d >= period.from && d <= period.to
  })

  const prevRange = getPreviousPeriod(period)
  const previousPeriodOrders = counted.filter((o) => {
    const d = o.created_at.slice(0, 10)
    return d >= prevRange.from && d <= prevRange.to
  })

  const currentRevenue = sum(currentPeriodOrders.map((o) => o.total))
  const previousRevenue = sum(previousPeriodOrders.map((o) => o.total))

  const revenueGrowth: GrowthRate = {
    current: round2(currentRevenue),
    previous: round2(previousRevenue),
    changePercent: previousRevenue > 0 ? round2(((currentRevenue - previousRevenue) / previousRevenue) * 100) : null,
  }

  const orderGrowth: GrowthRate = {
    current: currentPeriodOrders.length,
    previous: previousPeriodOrders.length,
    changePercent: previousPeriodOrders.length > 0
      ? round2(((currentPeriodOrders.length - previousPeriodOrders.length) / previousPeriodOrders.length) * 100)
      : null,
  }

  return { orderVolumeByPeriod, topProducts, peakHours, revenueGrowth, orderGrowth }
}

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------

export function computeInventoryAnalytics(
  inventory: { product_id: string; quantity: number; low_stock_threshold: number; product?: { name: string } | null }[],
): InventoryAnalytics {
  let totalStockValue = 0
  let lowStockCount = 0
  let outOfStockCount = 0

  const stockByProduct: StockByProduct[] = inventory.map((item) => {
    const qty = item.quantity
    let status = 'in_stock'
    if (qty === 0) {
      status = 'out_of_stock'
      outOfStockCount++
    } else if (qty <= item.low_stock_threshold) {
      status = 'low_stock'
      lowStockCount++
    }

    return {
      productName: (item.product as { name: string } | null)?.name ?? 'Unknown',
      quantity: qty,
      status,
    }
  })

  stockByProduct.sort((a, b) => a.quantity - b.quantity)

  return {
    totalStockValue,
    lowStockCount,
    outOfStockCount,
    totalProducts: inventory.length,
    stockByProduct,
  }
}

// ---------------------------------------------------------------------------
// Customer Analytics
// ---------------------------------------------------------------------------

export function computeCustomerAnalytics(
  customers: { id: string; name: string; created_at: string }[],
  orders: { id: string; status: string; total: number; currency: string; created_at: string; customer_id: string | null }[],
  orderItems: { order_id: string; product_id: string | null; product_name: string; quantity: number }[],
  period: PeriodRange,
): CustomerAnalytics {
  const counted = orders.filter((o) => o.status !== 'cancelled')
  const intervals = generatePeriodIntervals(period)

  const newCustomersByPeriod: NewCustomersByPeriod[] = intervals.map((interval) => {
    const periodCustomers = customers.filter((c) => {
      const d = c.created_at.slice(0, 10)
      return d >= interval.from && d <= interval.to
    })
    return { period: interval.label, count: periodCustomers.length }
  })

  const customerOrdersMap = new Map<string, { orders: typeof counted; name: string }>()
  for (const order of counted) {
    if (!order.customer_id) continue
    const existing = customerOrdersMap.get(order.customer_id) ?? { orders: [], name: '' }
    existing.orders.push(order)
    const customer = customers.find((c) => c.id === order.customer_id)
    if (customer) existing.name = customer.name
    customerOrdersMap.set(order.customer_id, existing)
  }

  const topCustomersByLifetimeValue: CustomerLifetimeValue[] = [...customerOrdersMap.entries()]
    .map(([customerId, data]) => {
      const totalSpend = round2(sum(data.orders.map((o) => o.total)))
      const orderCount = data.orders.length
      return {
        customerId,
        name: data.name,
        totalSpend,
        orderCount,
        averageOrderValue: orderCount > 0 ? round2(totalSpend / orderCount) : null,
      }
    })
    .sort((a, b) => b.totalSpend - a.totalSpend)
    .slice(0, 20)

  const segmentCounts = new Map<string, { count: number; revenue: number }>()
  for (const [customerId, data] of customerOrdersMap) {
    const orderInputs: OrderInput[] = data.orders.map((o) => ({
      id: o.id,
      status: o.status,
      total: o.total,
      currency: o.currency,
      created_at: o.created_at,
      items: orderItems.filter((item) => item.order_id === o.id).map((item) => ({
        product_id: item.product_id,
        product_name: item.product_name,
        quantity: item.quantity,
      })),
    }))
    const metrics = computeCustomerIntelligence(customerId, orderInputs)
    const result = segmentCustomer(metrics)
    const primary = result.primary ?? 'inactive'
    const existing = segmentCounts.get(primary) ?? { count: 0, revenue: 0 }
    existing.count++
    existing.revenue += sum(data.orders.map((o) => o.total))
    segmentCounts.set(primary, existing)
  }

  const segmentBreakdown: SegmentBreakdown[] = [...segmentCounts.entries()]
    .map(([segment, data]) => ({
      segment,
      count: data.count,
      revenue: round2(data.revenue),
    }))
    .sort((a, b) => b.count - a.count)

  return {
    totalCustomers: customers.length,
    newCustomersByPeriod,
    topCustomersByLifetimeValue,
    segmentBreakdown,
  }
}

// ---------------------------------------------------------------------------
// Marketing Performance
// ---------------------------------------------------------------------------

export function computeMarketingPerformance(
  campaigns: { id: string; name: string; status: string }[],
  publications: { id: string; campaign_id: string; channel: string; status: string }[],
): MarketingPerformance {
  const channelBreakdownMap = new Map<string, { published: number; failed: number; total: number }>()
  for (const pub of publications) {
    const existing = channelBreakdownMap.get(pub.channel) ?? { published: 0, failed: 0, total: 0 }
    existing.total++
    if (pub.status === 'published') existing.published++
    if (pub.status === 'failed') existing.failed++
    channelBreakdownMap.set(pub.channel, existing)
  }

  const channelBreakdown: ChannelPerformance[] = [...channelBreakdownMap.entries()]
    .map(([channel, data]) => ({ channel, ...data }))

  const campaignPerformanceMap = new Map<string, { name: string; status: string; publications: number; channels: Set<string> }>()
  for (const pub of publications) {
    const campaign = campaigns.find((c) => c.id === pub.campaign_id)
    if (!campaign) continue
    const existing = campaignPerformanceMap.get(pub.campaign_id) ?? { name: campaign.name, status: campaign.status, publications: 0, channels: new Set() }
    existing.publications++
    existing.channels.add(pub.channel)
    campaignPerformanceMap.set(pub.campaign_id, existing)
  }

  const campaignPerformance: CampaignPerformance[] = [...campaignPerformanceMap.entries()]
    .map(([campaignId, data]) => ({
      campaignId,
      name: data.name,
      status: data.status,
      publications: data.publications,
      channels: [...data.channels],
    }))
    .sort((a, b) => b.publications - a.publications)

  return {
    totalCampaigns: campaigns.length,
    totalPublications: publications.length,
    channelBreakdown,
    campaignPerformance,
  }
}

// ---------------------------------------------------------------------------
// Full snapshot builder
// ---------------------------------------------------------------------------

export interface SnapshotInput {
  orders: { id: string; status: string; total: number; currency: string; created_at: string; customer_id: string | null }[]
  orderItems: { order_id: string; product_id: string | null; product_name: string; unit_price: number; quantity: number; subtotal: number }[]
  products: { id: string; name: string; price: number; cost_price: number | null }[]
  variants: { id: string; product_id: string; price: number | null; cost_price: number | null }[]
  inventory: { product_id: string; quantity: number; low_stock_threshold: number; product?: { name: string } | null }[]
  customers: { id: string; name: string; created_at: string }[]
  campaigns: { id: string; name: string; status: string }[]
  publications: { id: string; campaign_id: string; channel: string; status: string }[]
  period: PeriodRange
  currency: string
  isManager: boolean
}

export function buildAnalyticsSnapshot(input: SnapshotInput): AnalyticsSnapshot {
  const { period, currency, isManager } = input

  const revenue = computeRevenueMetrics(input.orders, input.orderItems, input.products, period, currency)

  const profit = isManager ? computeProfitMetrics(input.orders, input.orderItems, input.products, input.variants) : null

  const sales = computeSalesTrends(input.orders, input.orderItems, input.products, period)

  const inventory = computeInventoryAnalytics(input.inventory)

  const customer = computeCustomerAnalytics(input.customers, input.orders, input.orderItems, period)

  const marketing = computeMarketingPerformance(input.campaigns, input.publications)

  return { revenue, profit, sales, inventory, customer, marketing, period, currency, isManager }
}
