import { describe, expect, it } from 'vitest'

import {
  exportRevenueCsv,
  exportProfitCsv,
  exportSalesCsv,
  exportInventoryCsv,
  exportCustomerCsv,
  exportMarketingCsv,
  generateExportFilename,
} from './export'
import type { AnalyticsSnapshot } from './types'

function baseSnapshot(overrides: Partial<AnalyticsSnapshot> = {}): AnalyticsSnapshot {
  return {
    revenue: {
      totalRevenue: 10000,
      totalOrders: 5,
      averageOrderValue: 2000,
      revenueByPeriod: [
        { period: '2026-07-01', revenue: 5000, orders: 3 },
        { period: '2026-07-02', revenue: 5000, orders: 2 },
      ],
      revenueByProduct: [
        { productId: 'p-1', productName: 'Jollof', revenue: 6000, quantity: 3 },
        { productId: 'p-2', productName: 'Fried Rice', revenue: 4000, quantity: 2 },
      ],
      currency: 'NGN',
    },
    profit: {
      totalCost: 5000,
      totalRevenue: 10000,
      grossProfit: 5000,
      grossMarginPercent: 50,
      profitByProduct: [
        { productId: 'p-1', productName: 'Jollof', revenue: 6000, cost: 3000, margin: 3000, marginPercent: 50 },
        { productId: 'p-2', productName: 'Fried Rice', revenue: 4000, cost: 2000, margin: 2000, marginPercent: 50 },
      ],
    },
    sales: {
      orderVolumeByPeriod: [
        { period: '2026-07-01', count: 3 },
        { period: '2026-07-02', count: 2 },
      ],
      topProducts: [],
      peakHours: [],
      revenueGrowth: { current: 10000, previous: 8000, changePercent: 25 },
      orderGrowth: { current: 5, previous: 4, changePercent: 25 },
    },
    inventory: {
      totalStockValue: 0,
      lowStockCount: 1,
      outOfStockCount: 0,
      totalProducts: 3,
      stockByProduct: [
        { productName: 'Low Item', quantity: 2, status: 'low_stock' },
        { productName: 'OK Item', quantity: 50, status: 'in_stock' },
      ],
    },
    customer: {
      totalCustomers: 10,
      newCustomersByPeriod: [{ period: '2026-07-01', count: 5 }],
      topCustomersByLifetimeValue: [
        { customerId: 'c-1', name: 'Alice', totalSpend: 5000, orderCount: 3, averageOrderValue: 1666.67 },
      ],
      segmentBreakdown: [
        { segment: 'vip', count: 2, revenue: 8000 },
        { segment: 'regular', count: 8, revenue: 2000 },
      ],
    },
    marketing: {
      totalCampaigns: 2,
      totalPublications: 5,
      channelBreakdown: [
        { channel: 'telegram', published: 3, failed: 1, total: 4 },
      ],
      campaignPerformance: [
        { campaignId: 'c-1', name: 'Summer Sale', status: 'active', publications: 3, channels: ['telegram', 'whatsapp'] },
      ],
    },
    period: { from: '2026-07-01', to: '2026-07-31' },
    currency: 'NGN',
    isManager: true,
    ...overrides,
  }
}

describe('CSV export', () => {
  describe('exportRevenueCsv', () => {
    it('produces valid CSV with headers', () => {
      const csv = exportRevenueCsv(baseSnapshot())
      const lines = csv.split('\n')
      expect(lines[0]).toBe('Period,Revenue,Orders,Average Order Value')
      expect(lines.length).toBe(3) // header + 2 rows
    })

    it('handles empty revenue data', () => {
      const snapshot = baseSnapshot()
      snapshot.revenue.revenueByPeriod = []
      const csv = exportRevenueCsv(snapshot)
      const lines = csv.split('\n')
      expect(lines.length).toBe(1) // header only
    })
  })

  describe('exportProfitCsv', () => {
    it('returns null for non-manager', () => {
      const snapshot = baseSnapshot({ isManager: false, profit: null })
      expect(exportProfitCsv(snapshot)).toBeNull()
    })

    it('returns null when profit is null', () => {
      const snapshot = baseSnapshot({ profit: null })
      expect(exportProfitCsv(snapshot)).toBeNull()
    })

    it('produces CSV with profit headers for manager', () => {
      const csv = exportProfitCsv(baseSnapshot())
      expect(csv).not.toBeNull()
      const lines = csv!.split('\n')
      expect(lines[0]).toBe('Product,Revenue,Cost,Margin,Margin %')
      expect(lines.length).toBe(3) // header + 2 rows
    })

    it('includes margin percentage with % suffix', () => {
      const csv = exportProfitCsv(baseSnapshot())
      expect(csv).toContain('50.0%')
    })
  })

  describe('exportSalesCsv', () => {
    it('produces valid CSV', () => {
      const csv = exportSalesCsv(baseSnapshot())
      const lines = csv.split('\n')
      expect(lines[0]).toBe('Period,Order Count')
      expect(lines.length).toBe(3)
    })
  })

  describe('exportInventoryCsv', () => {
    it('produces valid CSV', () => {
      const csv = exportInventoryCsv(baseSnapshot())
      const lines = csv.split('\n')
      expect(lines[0]).toBe('Product,Quantity,Status')
      expect(lines.length).toBe(3) // header + 2 products
    })
  })

  describe('exportCustomerCsv', () => {
    it('produces valid CSV', () => {
      const csv = exportCustomerCsv(baseSnapshot())
      const lines = csv.split('\n')
      expect(lines[0]).toBe('Customer,Orders,Total Spend,Average Order Value')
      expect(lines.length).toBe(2) // header + 1 customer
    })
  })

  describe('exportMarketingCsv', () => {
    it('produces valid CSV', () => {
      const csv = exportMarketingCsv(baseSnapshot())
      const lines = csv.split('\n')
      expect(lines[0]).toBe('Campaign,Status,Publications,Channels')
      expect(lines.length).toBe(2) // header + 1 campaign
    })

    it('includes comma-separated channels', () => {
      const csv = exportMarketingCsv(baseSnapshot())
      expect(csv).toContain('telegram, whatsapp')
    })
  })
})

describe('generateExportFilename', () => {
  it('generates a date-stamped filename', () => {
    const filename = generateExportFilename('revenue', 'My Business')
    expect(filename).toMatch(/^my_business_revenue_\d{4}-\d{2}-\d{2}\.csv$/)
  })

  it('sanitizes special characters', () => {
    const filename = generateExportFilename('sales', 'Biz & Co.')
    expect(filename).toMatch(/^biz___co__sales_/)
  })
})
