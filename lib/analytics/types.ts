/**
 * Phase 8 — Business Intelligence & Analytics types.
 *
 * All analytics are computed from existing Phase 2/6/7 data.
 * No new database tables. Cost/margin data is manager-gated.
 */

export type PeriodPreset = 'today' | '7d' | '30d' | '90d' | '12m'

export interface PeriodRange {
  from: string
  to: string
}

export interface RevenueByPeriod {
  period: string
  revenue: number
  orders: number
}

export interface RevenueByProduct {
  productId: string
  productName: string
  revenue: number
  quantity: number
}

export interface RevenueMetrics {
  totalRevenue: number
  totalOrders: number
  averageOrderValue: number
  revenueByPeriod: RevenueByPeriod[]
  revenueByProduct: RevenueByProduct[]
  currency: string
}

export interface ProfitByProduct {
  productId: string
  productName: string
  revenue: number
  cost: number | null
  margin: number | null
  marginPercent: number | null
}

export interface ProfitMetrics {
  totalCost: number | null
  totalRevenue: number
  grossProfit: number | null
  grossMarginPercent: number | null
  profitByProduct: ProfitByProduct[]
}

export interface OrderVolumeByPeriod {
  period: string
  count: number
}

export interface TopProduct {
  productName: string
  quantity: number
  revenue: number
}

export interface PeakHour {
  hour: number
  orders: number
}

export interface GrowthRate {
  current: number
  previous: number
  changePercent: number | null
}

export interface SalesTrends {
  orderVolumeByPeriod: OrderVolumeByPeriod[]
  topProducts: TopProduct[]
  peakHours: PeakHour[]
  revenueGrowth: GrowthRate
  orderGrowth: GrowthRate
}

export interface StockByProduct {
  productName: string
  quantity: number
  status: string
}

export interface InventoryAnalytics {
  totalStockValue: number
  lowStockCount: number
  outOfStockCount: number
  totalProducts: number
  stockByProduct: StockByProduct[]
}

export interface NewCustomersByPeriod {
  period: string
  count: number
}

export interface CustomerLifetimeValue {
  customerId: string
  name: string
  totalSpend: number
  orderCount: number
  averageOrderValue: number | null
}

export interface SegmentBreakdown {
  segment: string
  count: number
  revenue: number
}

export interface CustomerAnalytics {
  totalCustomers: number
  newCustomersByPeriod: NewCustomersByPeriod[]
  topCustomersByLifetimeValue: CustomerLifetimeValue[]
  segmentBreakdown: SegmentBreakdown[]
}

export interface ChannelPerformance {
  channel: string
  published: number
  failed: number
  total: number
}

export interface CampaignPerformance {
  campaignId: string
  name: string
  status: string
  publications: number
  channels: string[]
}

export interface MarketingPerformance {
  totalCampaigns: number
  totalPublications: number
  channelBreakdown: ChannelPerformance[]
  campaignPerformance: CampaignPerformance[]
}

export interface AnalyticsSnapshot {
  revenue: RevenueMetrics
  profit: ProfitMetrics | null
  sales: SalesTrends
  inventory: InventoryAnalytics
  customer: CustomerAnalytics
  marketing: MarketingPerformance
  period: PeriodRange
  currency: string
  isManager: boolean
}

export interface AdvisorMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface AdvisorTurnResult {
  response: string
  citations: string[]
}

export interface ExportRow {
  [key: string]: string | number | null
}
