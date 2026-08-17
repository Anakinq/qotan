import { describe, expect, it } from 'vitest'

import {
  computeRevenueMetrics,
  computeProfitMetrics,
  computeSalesTrends,
  computeInventoryAnalytics,
  computeCustomerAnalytics,
  computeMarketingPerformance,
  buildAnalyticsSnapshot,
  type SnapshotInput,
} from './service'

function makePeriod() {
  return { from: '2026-07-01', to: '2026-07-31' }
}

describe('computeRevenueMetrics', () => {
  it('computes total revenue from non-cancelled orders', () => {
    const orders = [
      { id: 'o-1', status: 'completed', total: 5000, currency: 'NGN', created_at: '2026-07-05T10:00:00Z' },
      { id: 'o-2', status: 'cancelled', total: 3000, currency: 'NGN', created_at: '2026-07-06T10:00:00Z' },
      { id: 'o-3', status: 'completed', total: 8000, currency: 'NGN', created_at: '2026-07-10T10:00:00Z' },
    ]
    const result = computeRevenueMetrics(orders, [], [], makePeriod(), 'NGN')
    expect(result.totalRevenue).toBe(13000)
    expect(result.totalOrders).toBe(2)
    expect(result.averageOrderValue).toBe(6500)
  })

  it('returns zero when there are no orders', () => {
    const result = computeRevenueMetrics([], [], [], makePeriod(), 'NGN')
    expect(result.totalRevenue).toBe(0)
    expect(result.totalOrders).toBe(0)
    expect(result.averageOrderValue).toBe(0)
  })

  it('groups revenue by period', () => {
    const orders = [
      { id: 'o-1', status: 'completed', total: 1000, currency: 'NGN', created_at: '2026-07-01T10:00:00Z' },
      { id: 'o-2', status: 'completed', total: 2000, currency: 'NGN', created_at: '2026-07-15T10:00:00Z' },
    ]
    const result = computeRevenueMetrics(orders, [], [], makePeriod(), 'NGN')
    expect(result.revenueByPeriod.length).toBeGreaterThan(0)
    const totalFromPeriods = result.revenueByPeriod.reduce((s, p) => s + p.revenue, 0)
    expect(totalFromPeriods).toBe(3000)
  })

  it('aggregates revenue by product', () => {
    const orders = [
      { id: 'o-1', status: 'completed', total: 5000, currency: 'NGN', created_at: '2026-07-05T10:00:00Z' },
    ]
    const orderItems = [
      { order_id: 'o-1', product_id: 'p-1', product_name: 'Jollof', unit_price: 3000, quantity: 1, subtotal: 3000 },
      { order_id: 'o-1', product_id: 'p-2', product_name: 'Fried Rice', unit_price: 2000, quantity: 1, subtotal: 2000 },
    ]
    const products = [
      { id: 'p-1', name: 'Jollof' },
      { id: 'p-2', name: 'Fried Rice' },
    ]
    const result = computeRevenueMetrics(orders, orderItems, products, makePeriod(), 'NGN')
    expect(result.revenueByProduct.length).toBe(2)
    expect(result.revenueByProduct[0].productName).toBe('Jollof')
    expect(result.revenueByProduct[0].revenue).toBe(3000)
  })

  it('includes the currency', () => {
    const result = computeRevenueMetrics([], [], [], makePeriod(), 'USD')
    expect(result.currency).toBe('USD')
  })
})

describe('computeProfitMetrics', () => {
  const baseOrders = [
    { id: 'o-1', status: 'completed', total: 10000, currency: 'NGN' },
  ]
  const baseItems = [
    { order_id: 'o-1', product_id: 'p-1', product_name: 'Item A', unit_price: 6000, quantity: 1, subtotal: 6000 },
    { order_id: 'o-1', product_id: 'p-2', product_name: 'Item B', unit_price: 4000, quantity: 1, subtotal: 4000 },
  ]

  it('computes profit when cost prices are available', () => {
    const products = [
      { id: 'p-1', name: 'Item A', price: 6000, cost_price: 3000 },
      { id: 'p-2', name: 'Item B', price: 4000, cost_price: 2000 },
    ]
    const result = computeProfitMetrics(baseOrders, baseItems, products, [])
    expect(result).not.toBeNull()
    expect(result!.totalCost).toBe(5000)
    expect(result!.grossProfit).toBe(5000)
    expect(result!.grossMarginPercent).toBe(50)
  })

  it('returns null costs when no products have cost prices', () => {
    const products = [
      { id: 'p-1', name: 'Item A', price: 6000, cost_price: null },
      { id: 'p-2', name: 'Item B', price: 4000, cost_price: null },
    ]
    const result = computeProfitMetrics(baseOrders, baseItems, products, [])
    expect(result).not.toBeNull()
    expect(result!.totalCost).toBeNull()
    expect(result!.grossProfit).toBeNull()
  })

  it('uses variant cost when available', () => {
    const products = [
      { id: 'p-1', name: 'Item A', price: 6000, cost_price: 3000 },
      { id: 'p-2', name: 'Item B', price: 4000, cost_price: 2000 },
    ]
    const variants = [
      { id: 'p-1', product_id: 'p-1', price: 6000, cost_price: 1500 },
    ]
    const result = computeProfitMetrics(baseOrders, baseItems, products, variants)
    expect(result).not.toBeNull()
    expect(result!.totalCost).toBe(3500)
  })

  it('excludes cancelled orders', () => {
    const orders = [
      { id: 'o-1', status: 'cancelled', total: 10000, currency: 'NGN' },
    ]
    const products = [
      { id: 'p-1', name: 'Item A', price: 6000, cost_price: 3000 },
      { id: 'p-2', name: 'Item B', price: 4000, cost_price: 2000 },
    ]
    const result = computeProfitMetrics(orders, baseItems, products, [])
    expect(result).not.toBeNull()
    expect(result!.totalCost).toBeNull()
    expect(result!.grossProfit).toBeNull()
    expect(result!.profitByProduct).toHaveLength(0)
  })

  it('returns per-product margin data', () => {
    const products = [
      { id: 'p-1', name: 'Item A', price: 6000, cost_price: 3000 },
      { id: 'p-2', name: 'Item B', price: 4000, cost_price: 2000 },
    ]
    const result = computeProfitMetrics(baseOrders, baseItems, products, [])
    expect(result!.profitByProduct.length).toBe(2)
    for (const p of result!.profitByProduct) {
      expect(p.cost).not.toBeNull()
      expect(p.margin).not.toBeNull()
      expect(p.marginPercent).not.toBeNull()
    }
  })
})

describe('computeSalesTrends', () => {
  it('computes revenue and order growth rates', () => {
    const orders = [
      { id: 'o-1', status: 'completed', total: 1000, currency: 'NGN', created_at: '2026-07-05T10:00:00Z' },
      { id: 'o-2', status: 'completed', total: 2000, currency: 'NGN', created_at: '2026-07-10T10:00:00Z' },
    ]
    const result = computeSalesTrends(orders, [], [], makePeriod())
    expect(result.revenueGrowth.current).toBe(3000)
    expect(result.orderGrowth.current).toBe(2)
    expect(result.revenueGrowth.previous).toBeGreaterThanOrEqual(0)
    expect(result.orderGrowth.previous).toBeGreaterThanOrEqual(0)
  })

  it('finds top products by quantity', () => {
    const orders = [
      { id: 'o-1', status: 'completed', total: 5000, currency: 'NGN', created_at: '2026-07-05T10:00:00Z' },
    ]
    const orderItems = [
      { order_id: 'o-1', product_name: 'Jollof', quantity: 3, subtotal: 3000 },
      { order_id: 'o-1', product_name: 'Fried Rice', quantity: 1, subtotal: 2000 },
    ]
    const result = computeSalesTrends(orders, orderItems, [], makePeriod())
    expect(result.topProducts.length).toBe(2)
    expect(result.topProducts[0].productName).toBe('Jollof')
    expect(result.topProducts[0].quantity).toBe(3)
  })

  it('finds peak hours', () => {
    const orders = [
      { id: 'o-1', status: 'completed', total: 1000, currency: 'NGN', created_at: '2026-07-05T14:00:00Z' },
      { id: 'o-2', status: 'completed', total: 1000, currency: 'NGN', created_at: '2026-07-05T14:30:00Z' },
      { id: 'o-3', status: 'completed', total: 1000, currency: 'NGN', created_at: '2026-07-06T10:00:00Z' },
    ]
    const result = computeSalesTrends(orders, [], [], makePeriod())
    expect(result.peakHours.length).toBeGreaterThan(0)
    expect(result.peakHours[0].hour).toBe(14)
    expect(result.peakHours[0].orders).toBe(2)
  })

  it('returns empty data when there are no orders', () => {
    const result = computeSalesTrends([], [], [], makePeriod())
    expect(result.orderVolumeByPeriod.length).toBeGreaterThan(0)
    expect(result.topProducts).toHaveLength(0)
    expect(result.peakHours).toHaveLength(0)
  })
})

describe('computeInventoryAnalytics', () => {
  it('counts low stock and out of stock items', () => {
    const inventory = [
      { product_id: 'p-1', quantity: 0, low_stock_threshold: 5, product: { name: 'Out Item' } },
      { product_id: 'p-2', quantity: 3, low_stock_threshold: 5, product: { name: 'Low Item' } },
      { product_id: 'p-3', quantity: 50, low_stock_threshold: 5, product: { name: 'OK Item' } },
    ]
    const result = computeInventoryAnalytics(inventory)
    expect(result.totalProducts).toBe(3)
    expect(result.outOfStockCount).toBe(1)
    expect(result.lowStockCount).toBe(1)
  })

  it('marks products as in_stock, low_stock, or out_of_stock', () => {
    const inventory = [
      { product_id: 'p-1', quantity: 0, low_stock_threshold: 5, product: { name: 'A' } },
      { product_id: 'p-2', quantity: 3, low_stock_threshold: 5, product: { name: 'B' } },
      { product_id: 'p-3', quantity: 50, low_stock_threshold: 5, product: { name: 'C' } },
    ]
    const result = computeInventoryAnalytics(inventory)
    const statuses = result.stockByProduct.map((p) => p.status)
    expect(statuses).toContain('out_of_stock')
    expect(statuses).toContain('low_stock')
    expect(statuses).toContain('in_stock')
  })

  it('handles missing product names gracefully', () => {
    const inventory = [
      { product_id: 'p-1', quantity: 10, low_stock_threshold: 5, product: null },
    ]
    const result = computeInventoryAnalytics(inventory)
    expect(result.stockByProduct[0].productName).toBe('Unknown')
  })

  it('sorts by quantity ascending', () => {
    const inventory = [
      { product_id: 'p-1', quantity: 50, low_stock_threshold: 5, product: { name: 'A' } },
      { product_id: 'p-2', quantity: 5, low_stock_threshold: 5, product: { name: 'B' } },
    ]
    const result = computeInventoryAnalytics(inventory)
    expect(result.stockByProduct[0].quantity).toBe(5)
    expect(result.stockByProduct[1].quantity).toBe(50)
  })
})

describe('computeCustomerAnalytics', () => {
  const customers = [
    { id: 'c-1', name: 'Alice', created_at: '2026-07-01T10:00:00Z' },
    { id: 'c-2', name: 'Bob', created_at: '2026-07-15T10:00:00Z' },
  ]
  const orders = [
    { id: 'o-1', status: 'completed', total: 5000, currency: 'NGN', created_at: '2026-07-05T10:00:00Z', customer_id: 'c-1' },
    { id: 'o-2', status: 'completed', total: 3000, currency: 'NGN', created_at: '2026-07-20T10:00:00Z', customer_id: 'c-2' },
    { id: 'o-3', status: 'cancelled', total: 2000, currency: 'NGN', created_at: '2026-07-25T10:00:00Z', customer_id: 'c-1' },
  ]
  const orderItems = [
    { order_id: 'o-1', product_id: 'p-1', product_name: 'Item', quantity: 1 },
    { order_id: 'o-2', product_id: 'p-1', product_name: 'Item', quantity: 2 },
  ]

  it('counts total customers', () => {
    const result = computeCustomerAnalytics(customers, orders, orderItems, makePeriod())
    expect(result.totalCustomers).toBe(2)
  })

  it('groups new customers by period', () => {
    const result = computeCustomerAnalytics(customers, orders, orderItems, makePeriod())
    expect(result.newCustomersByPeriod.length).toBeGreaterThan(0)
    const totalNew = result.newCustomersByPeriod.reduce((s, p) => s + p.count, 0)
    expect(totalNew).toBe(2)
  })

  it('computes top customers by lifetime value', () => {
    const result = computeCustomerAnalytics(customers, orders, orderItems, makePeriod())
    expect(result.topCustomersByLifetimeValue.length).toBe(2)
    expect(result.topCustomersByLifetimeValue[0].name).toBe('Alice')
    expect(result.topCustomersByLifetimeValue[0].totalSpend).toBe(5000)
  })

  it('excludes cancelled orders from lifetime value', () => {
    const result = computeCustomerAnalytics(customers, orders, orderItems, makePeriod())
    const alice = result.topCustomersByLifetimeValue.find((c) => c.name === 'Alice')
    expect(alice!.totalSpend).toBe(5000)
    expect(alice!.orderCount).toBe(1)
  })

  it('provides segment breakdown', () => {
    const result = computeCustomerAnalytics(customers, orders, orderItems, makePeriod())
    expect(result.segmentBreakdown.length).toBeGreaterThan(0)
    const totalSegmented = result.segmentBreakdown.reduce((s, seg) => s + seg.count, 0)
    expect(totalSegmented).toBe(2)
  })
})

describe('computeMarketingPerformance', () => {
  it('counts campaigns and publications', () => {
    const campaigns = [
      { id: 'c-1', name: 'Campaign 1', status: 'active' },
      { id: 'c-2', name: 'Campaign 2', status: 'completed' },
    ]
    const publications = [
      { id: 'pub-1', campaign_id: 'c-1', channel: 'telegram', status: 'published' },
      { id: 'pub-2', campaign_id: 'c-1', channel: 'whatsapp', status: 'published' },
      { id: 'pub-3', campaign_id: 'c-2', channel: 'telegram', status: 'failed' },
    ]
    const result = computeMarketingPerformance(campaigns, publications)
    expect(result.totalCampaigns).toBe(2)
    expect(result.totalPublications).toBe(3)
  })

  it('breaks down channel performance', () => {
    const campaigns = [{ id: 'c-1', name: 'Campaign 1', status: 'active' }]
    const publications = [
      { id: 'pub-1', campaign_id: 'c-1', channel: 'telegram', status: 'published' },
      { id: 'pub-2', campaign_id: 'c-1', channel: 'telegram', status: 'failed' },
      { id: 'pub-3', campaign_id: 'c-1', channel: 'whatsapp', status: 'published' },
    ]
    const result = computeMarketingPerformance(campaigns, publications)
    expect(result.channelBreakdown.length).toBe(2)
    const tg = result.channelBreakdown.find((ch) => ch.channel === 'telegram')!
    expect(tg.published).toBe(1)
    expect(tg.failed).toBe(1)
  })

  it('groups publications by campaign', () => {
    const campaigns = [{ id: 'c-1', name: 'Campaign 1', status: 'active' }]
    const publications = [
      { id: 'pub-1', campaign_id: 'c-1', channel: 'telegram', status: 'published' },
      { id: 'pub-2', campaign_id: 'c-1', channel: 'whatsapp', status: 'published' },
    ]
    const result = computeMarketingPerformance(campaigns, publications)
    expect(result.campaignPerformance.length).toBe(1)
    expect(result.campaignPerformance[0].publications).toBe(2)
    expect(result.campaignPerformance[0].channels).toContain('telegram')
    expect(result.campaignPerformance[0].channels).toContain('whatsapp')
  })
})

describe('buildAnalyticsSnapshot', () => {
  it('builds a complete snapshot for a manager', () => {
    const input: SnapshotInput = {
      orders: [
        { id: 'o-1', status: 'completed', total: 5000, currency: 'NGN', created_at: '2026-07-05T10:00:00Z', customer_id: 'c-1' },
      ],
      orderItems: [
        { order_id: 'o-1', product_id: 'p-1', product_name: 'Jollof', unit_price: 5000, quantity: 1, subtotal: 5000 },
      ],
      products: [{ id: 'p-1', name: 'Jollof', price: 5000, cost_price: 3000 }],
      variants: [],
      inventory: [{ product_id: 'p-1', quantity: 10, low_stock_threshold: 5, product: { name: 'Jollof' } }],
      customers: [{ id: 'c-1', name: 'Alice', created_at: '2026-07-01T10:00:00Z' }],
      campaigns: [],
      publications: [],
      period: makePeriod(),
      currency: 'NGN',
      isManager: true,
    }
    const snapshot = buildAnalyticsSnapshot(input)
    expect(snapshot.isManager).toBe(true)
    expect(snapshot.revenue.totalRevenue).toBe(5000)
    expect(snapshot.profit).not.toBeNull()
    expect(snapshot.profit!.totalCost).toBe(3000)
    expect(snapshot.profit!.grossProfit).toBe(2000)
    expect(snapshot.sales.topProducts.length).toBe(1)
    expect(snapshot.inventory.totalProducts).toBe(1)
    expect(snapshot.customer.totalCustomers).toBe(1)
    expect(snapshot.marketing.totalCampaigns).toBe(0)
  })

  it('excludes profit data for non-managers', () => {
    const input: SnapshotInput = {
      orders: [
        { id: 'o-1', status: 'completed', total: 5000, currency: 'NGN', created_at: '2026-07-05T10:00:00Z', customer_id: null },
      ],
      orderItems: [],
      products: [{ id: 'p-1', name: 'Jollof', price: 5000, cost_price: 3000 }],
      variants: [],
      inventory: [],
      customers: [],
      campaigns: [],
      publications: [],
      period: makePeriod(),
      currency: 'NGN',
      isManager: false,
    }
    const snapshot = buildAnalyticsSnapshot(input)
    expect(snapshot.isManager).toBe(false)
    expect(snapshot.profit).toBeNull()
    expect(snapshot.revenue.totalRevenue).toBe(5000)
  })

  it('passes the period and currency through', () => {
    const input: SnapshotInput = {
      orders: [],
      orderItems: [],
      products: [],
      variants: [],
      inventory: [],
      customers: [],
      campaigns: [],
      publications: [],
      period: { from: '2026-01-01', to: '2026-12-31' },
      currency: 'USD',
      isManager: false,
    }
    const snapshot = buildAnalyticsSnapshot(input)
    expect(snapshot.period.from).toBe('2026-01-01')
    expect(snapshot.period.to).toBe('2026-12-31')
    expect(snapshot.currency).toBe('USD')
  })
})
