'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BarChart3,
  DollarSign,
  Package,
  ShoppingCart,
  TrendingUp,
  Users,
  Megaphone,
  Bot,
  Download,
} from 'lucide-react'

import type { AnalyticsSnapshot, PeriodPreset } from '@/lib/analytics/types'
import type { BusinessRole } from '@/lib/types/database'
import { MetricCard, MetricsGrid } from '@/components/analytics/metrics-cards'
import {
  RevenueLineChart,
  OrderVolumeChart,
  HorizontalBarChart,
  SegmentPieChart,
  ChannelBarChart,
} from '@/components/analytics/charts'
import { AdvisorChat } from '@/components/analytics/advisor-chat'

interface AnalyticsPanelProps {
  businessId: string
  role: BusinessRole
}

type Tab = 'overview' | 'revenue' | 'profit' | 'sales' | 'inventory' | 'customer' | 'marketing' | 'advisor'

const TABS: { key: Tab; label: string; icon: typeof BarChart3; managerOnly?: boolean }[] = [
  { key: 'overview', label: 'Overview', icon: BarChart3 },
  { key: 'revenue', label: 'Revenue', icon: DollarSign },
  { key: 'profit', label: 'Profit', icon: TrendingUp, managerOnly: true },
  { key: 'sales', label: 'Sales', icon: ShoppingCart },
  { key: 'inventory', label: 'Inventory', icon: Package },
  { key: 'customer', label: 'Customers', icon: Users },
  { key: 'marketing', label: 'Marketing', icon: Megaphone },
  { key: 'advisor', label: 'AI Advisor', icon: Bot },
]

const PERIODS: { key: PeriodPreset; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: '90d', label: '90 days' },
  { key: '12m', label: '12 months' },
]

function formatMoney(amount: number, currency: string): string {
  return `${currency} ${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function formatNumber(n: number): string {
  return n.toLocaleString('en-US')
}

export function AnalyticsPanel({ businessId, role }: AnalyticsPanelProps) {
  const [period, setPeriod] = useState<PeriodPreset>('30d')
  const [snapshot, setSnapshot] = useState<AnalyticsSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<Tab>('overview')

  const isManager = role === 'owner' || role === 'admin'

  const visibleTabs = useMemo(
    () => TABS.filter((tab) => !tab.managerOnly || isManager),
    [isManager],
  )

  const fetchSnapshot = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch(`/api/businesses/${businessId}/analytics?period=${period}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? 'Unable to load analytics')
      setSnapshot(data.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load analytics')
    } finally {
      setLoading(false)
    }
  }, [businessId, period])

  useEffect(() => {
    fetchSnapshot()
  }, [fetchSnapshot])

  function handleExport() {
    if (!snapshot) return
    window.open(
      `/api/businesses/${businessId}/analytics/export?section=${activeTab === 'overview' ? 'revenue' : activeTab}&period=${period}`,
      '_blank',
    )
  }

  if (loading && !snapshot) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-[13px] text-[#9a9ba7]">Loading analytics...</div>
      </div>
    )
  }

  if (error && !snapshot) {
    return (
      <div className="rounded-xl border border-[#fce8e8] bg-[#fef8f8] p-6 text-center">
        <p className="text-[13px] text-[#cf222e]">{error}</p>
        <button onClick={fetchSnapshot} className="mt-3 text-[12px] text-[#5956d6] hover:underline">
          Try again
        </button>
      </div>
    )
  }

  if (!snapshot) return null

  const currency = snapshot.currency

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-[25px] font-semibold tracking-[-.04em]">Business Analytics</h2>
          <p className="mt-1 text-[13px] text-[#898a96]">
            Revenue, profit, sales, inventory, customer, and marketing analytics.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {PERIODS.map((p) => (
            <button
              key={p.key}
              onClick={() => setPeriod(p.key)}
              className={`rounded-lg px-3 py-1.5 text-[11px] font-medium transition-colors ${
                period === p.key
                  ? 'bg-[#5956d6] text-white'
                  : 'bg-[#f7f7fa] text-[#656671] hover:bg-[#eeefff]'
              }`}
            >
              {p.label}
            </button>
          ))}
          {activeTab !== 'advisor' && (
            <button
              onClick={handleExport}
              className="ml-2 inline-flex items-center gap-1.5 rounded-lg border border-[#e8e8ee] bg-white px-3 py-1.5 text-[11px] font-medium text-[#656671] hover:bg-[#f7f7fa]"
            >
              <Download className="size-3" />
              Export
            </button>
          )}
        </div>
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-[#e8e8ee] pb-px">
        {visibleTabs.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`flex items-center gap-1.5 whitespace-nowrap rounded-t-lg px-3 py-2 text-[12px] font-medium transition-colors ${
              activeTab === tab.key
                ? 'border-b-2 border-[#5956d6] bg-[#eeefff] text-[#4f4bc9]'
                : 'text-[#747681] hover:bg-[#f7f7fa]'
            }`}
          >
            <tab.icon className="size-3.5" />
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'overview' && (
        <OverviewTab snapshot={snapshot} currency={currency} />
      )}
      {activeTab === 'revenue' && (
        <RevenueTab snapshot={snapshot} currency={currency} />
      )}
      {activeTab === 'profit' && isManager && (
        <ProfitTab snapshot={snapshot} currency={currency} />
      )}
      {activeTab === 'sales' && (
        <SalesTab snapshot={snapshot} currency={currency} />
      )}
      {activeTab === 'inventory' && (
        <InventoryTab snapshot={snapshot} />
      )}
      {activeTab === 'customer' && (
        <CustomerTab snapshot={snapshot} currency={currency} />
      )}
      {activeTab === 'marketing' && (
        <MarketingTab snapshot={snapshot} />
      )}
      {activeTab === 'advisor' && (
        <AdvisorChat businessId={businessId} />
      )}
    </div>
  )
}

function OverviewTab({ snapshot, currency }: { snapshot: AnalyticsSnapshot; currency: string }) {
  const { revenue, profit, sales, customer } = snapshot
  const isManager = snapshot.isManager

  return (
    <div className="space-y-6">
      <MetricsGrid>
        <MetricCard
          label="Total Revenue"
          value={formatMoney(revenue.totalRevenue, currency)}
          changePercent={sales.revenueGrowth.changePercent}
          icon={<DollarSign className="size-4" />}
        />
        <MetricCard
          label="Total Orders"
          value={formatNumber(revenue.totalOrders)}
          changePercent={sales.orderGrowth.changePercent}
          icon={<ShoppingCart className="size-4" />}
        />
        <MetricCard
          label="Avg Order Value"
          value={formatMoney(revenue.averageOrderValue, currency)}
          changePercent={null}
          icon={<TrendingUp className="size-4" />}
        />
        {isManager && profit ? (
          <MetricCard
            label="Gross Margin"
            value={profit.grossMarginPercent !== null ? `${profit.grossMarginPercent.toFixed(1)}%` : 'N/A'}
            changePercent={null}
            subtitle={profit.grossProfit !== null ? `Profit: ${formatMoney(profit.grossProfit, currency)}` : undefined}
            icon={<BarChart3 className="size-4" />}
          />
        ) : (
          <MetricCard
            label="Customers"
            value={formatNumber(customer.totalCustomers)}
            changePercent={null}
            icon={<Users className="size-4" />}
          />
        )}
      </MetricsGrid>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <RevenueLineChart
          data={revenue.revenueByPeriod as unknown as Record<string, unknown>[]}
          title="Revenue Over Time"
        />
        <OrderVolumeChart
          data={sales.orderVolumeByPeriod as unknown as Record<string, unknown>[]}
          title="Orders Over Time"
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {revenue.revenueByProduct.length > 0 && (
          <HorizontalBarChart
            data={revenue.revenueByProduct.slice(0, 8).map((p) => ({ name: p.productName, value: p.revenue }))}
            title="Revenue by Product"
            valueLabel="Revenue"
          />
        )}
        {customer.segmentBreakdown.length > 0 && (
          <SegmentPieChart
            data={customer.segmentBreakdown.map((s) => ({ name: s.segment, value: s.count }))}
            title="Customer Segments"
          />
        )}
      </div>
    </div>
  )
}

function RevenueTab({ snapshot, currency }: { snapshot: AnalyticsSnapshot; currency: string }) {
  const { revenue } = snapshot

  return (
    <div className="space-y-6">
      <MetricsGrid>
        <MetricCard
          label="Total Revenue"
          value={formatMoney(revenue.totalRevenue, currency)}
          changePercent={null}
          icon={<DollarSign className="size-4" />}
        />
        <MetricCard
          label="Total Orders"
          value={formatNumber(revenue.totalOrders)}
          changePercent={null}
          icon={<ShoppingCart className="size-4" />}
        />
        <MetricCard
          label="Avg Order Value"
          value={formatMoney(revenue.averageOrderValue, currency)}
          changePercent={null}
          icon={<TrendingUp className="size-4" />}
        />
        <MetricCard
          label="Revenue Period"
          value={`${revenue.revenueByPeriod.length} intervals`}
          changePercent={null}
          icon={<BarChart3 className="size-4" />}
        />
      </MetricsGrid>

      <RevenueLineChart data={revenue.revenueByPeriod as unknown as Record<string, unknown>[]} title="Revenue Trend" height={350} />

      {revenue.revenueByProduct.length > 0 && (
        <HorizontalBarChart
          data={revenue.revenueByProduct.map((p) => ({ name: p.productName, value: p.revenue }))}
          title="Revenue by Product"
          height={Math.max(300, revenue.revenueByProduct.length * 40)}
          valueLabel="Revenue"
        />
      )}
    </div>
  )
}

function ProfitTab({ snapshot, currency }: { snapshot: AnalyticsSnapshot; currency: string }) {
  const profit = snapshot.profit
  if (!profit) {
    return (
      <div className="rounded-xl border border-[#e8e8ee] bg-white p-6 text-center">
        <p className="text-[13px] text-[#9a9ba7]">Profit data is not available.</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <MetricsGrid>
        <MetricCard
          label="Gross Profit"
          value={profit.grossProfit !== null ? formatMoney(profit.grossProfit, currency) : 'N/A'}
          changePercent={null}
          icon={<TrendingUp className="size-4" />}
        />
        <MetricCard
          label="Gross Margin"
          value={profit.grossMarginPercent !== null ? `${profit.grossMarginPercent.toFixed(1)}%` : 'N/A'}
          changePercent={null}
          icon={<BarChart3 className="size-4" />}
        />
        <MetricCard
          label="Total Cost"
          value={profit.totalCost !== null ? formatMoney(profit.totalCost, currency) : 'N/A'}
          changePercent={null}
          icon={<DollarSign className="size-4" />}
        />
        <MetricCard
          label="Total Revenue"
          value={formatMoney(profit.totalRevenue, currency)}
          changePercent={null}
          icon={<DollarSign className="size-4" />}
        />
      </MetricsGrid>

      {profit.profitByProduct.length > 0 && (
        <HorizontalBarChart
          data={profit.profitByProduct
            .filter((p) => p.margin !== null)
            .slice(0, 10)
            .map((p) => ({ name: p.productName, value: p.margin! }))}
          title="Margin by Product"
          height={Math.max(300, profit.profitByProduct.length * 40)}
          valueLabel="Margin"
        />
      )}
    </div>
  )
}

function SalesTab({ snapshot, currency }: { snapshot: AnalyticsSnapshot; currency: string }) {
  const { sales } = snapshot

  return (
    <div className="space-y-6">
      <MetricsGrid>
        <MetricCard
          label="Revenue Growth"
          value={sales.revenueGrowth.changePercent !== null ? `${sales.revenueGrowth.changePercent >= 0 ? '+' : ''}${sales.revenueGrowth.changePercent.toFixed(1)}%` : 'N/A'}
          changePercent={sales.revenueGrowth.changePercent}
          subtitle={`Current: ${formatMoney(sales.revenueGrowth.current, currency)}`}
          icon={<TrendingUp className="size-4" />}
        />
        <MetricCard
          label="Order Growth"
          value={sales.orderGrowth.changePercent !== null ? `${sales.orderGrowth.changePercent >= 0 ? '+' : ''}${sales.orderGrowth.changePercent.toFixed(1)}%` : 'N/A'}
          changePercent={sales.orderGrowth.changePercent}
          subtitle={`Current: ${formatNumber(sales.orderGrowth.current)} orders`}
          icon={<ShoppingCart className="size-4" />}
        />
        <MetricCard
          label="Top Product"
          value={sales.topProducts.length > 0 ? sales.topProducts[0].productName : 'N/A'}
          changePercent={null}
          subtitle={sales.topProducts.length > 0 ? `${sales.topProducts[0].quantity} units sold` : undefined}
          icon={<Package className="size-4" />}
        />
        <MetricCard
          label="Peak Hour"
          value={sales.peakHours.length > 0 ? `${sales.peakHours[0].hour}:00` : 'N/A'}
          changePercent={null}
          subtitle={sales.peakHours.length > 0 ? `${sales.peakHours[0].orders} orders` : undefined}
          icon={<BarChart3 className="size-4" />}
        />
      </MetricsGrid>

      <OrderVolumeChart data={sales.orderVolumeByPeriod as unknown as Record<string, unknown>[]} title="Order Volume Trend" height={350} />

      {sales.topProducts.length > 0 && (
        <HorizontalBarChart
          data={sales.topProducts.map((p) => ({ name: p.productName, value: p.quantity }))}
          title="Top Products by Quantity"
          height={Math.max(300, sales.topProducts.length * 40)}
          valueLabel="Units Sold"
        />
      )}
    </div>
  )
}

function InventoryTab({ snapshot }: { snapshot: AnalyticsSnapshot }) {
  const { inventory } = snapshot

  return (
    <div className="space-y-6">
      <MetricsGrid>
        <MetricCard
          label="Total Products"
          value={formatNumber(inventory.totalProducts)}
          changePercent={null}
          icon={<Package className="size-4" />}
        />
        <MetricCard
          label="Low Stock"
          value={formatNumber(inventory.lowStockCount)}
          changePercent={null}
          subtitle="Below threshold"
          icon={<Package className="size-4" />}
        />
        <MetricCard
          label="Out of Stock"
          value={formatNumber(inventory.outOfStockCount)}
          changePercent={null}
          icon={<Package className="size-4" />}
        />
        <MetricCard
          label="In Stock"
          value={formatNumber(inventory.totalProducts - inventory.lowStockCount - inventory.outOfStockCount)}
          changePercent={null}
          icon={<Package className="size-4" />}
        />
      </MetricsGrid>

      {inventory.stockByProduct.length > 0 && (
        <HorizontalBarChart
          data={inventory.stockByProduct.slice(0, 15).map((p) => ({ name: p.productName, value: p.quantity }))}
          title="Stock Levels"
          height={Math.max(300, Math.min(inventory.stockByProduct.length, 15) * 40)}
          valueLabel="Quantity"
        />
      )}
    </div>
  )
}

function CustomerTab({ snapshot, currency }: { snapshot: AnalyticsSnapshot; currency: string }) {
  const { customer } = snapshot

  return (
    <div className="space-y-6">
      <MetricsGrid>
        <MetricCard
          label="Total Customers"
          value={formatNumber(customer.totalCustomers)}
          changePercent={null}
          icon={<Users className="size-4" />}
        />
        <MetricCard
          label="Segments"
          value={formatNumber(customer.segmentBreakdown.length)}
          changePercent={null}
          icon={<BarChart3 className="size-4" />}
        />
        <MetricCard
          label="Top Customer"
          value={customer.topCustomersByLifetimeValue.length > 0 ? customer.topCustomersByLifetimeValue[0].name : 'N/A'}
          changePercent={null}
          subtitle={customer.topCustomersByLifetimeValue.length > 0 ? formatMoney(customer.topCustomersByLifetimeValue[0].totalSpend, currency) : undefined}
          icon={<Users className="size-4" />}
        />
        <MetricCard
          label="New Customers"
          value={formatNumber(customer.newCustomersByPeriod.reduce((sum, p) => sum + p.count, 0))}
          changePercent={null}
          icon={<Users className="size-4" />}
        />
      </MetricsGrid>

      {customer.segmentBreakdown.length > 0 && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <SegmentPieChart
            data={customer.segmentBreakdown.map((s) => ({ name: s.segment, value: s.count }))}
            title="Customer Segments"
          />
          <HorizontalBarChart
            data={customer.segmentBreakdown.map((s) => ({ name: s.segment, value: s.revenue }))}
            title="Revenue by Segment"
            valueLabel="Revenue"
          />
        </div>
      )}

      {customer.topCustomersByLifetimeValue.length > 0 && (
        <HorizontalBarChart
          data={customer.topCustomersByLifetimeValue.slice(0, 10).map((c) => ({ name: c.name, value: c.totalSpend }))}
          title="Top Customers by Lifetime Value"
          height={400}
          valueLabel="Lifetime Value"
        />
      )}
    </div>
  )
}

function MarketingTab({ snapshot }: { snapshot: AnalyticsSnapshot }) {
  const { marketing } = snapshot

  return (
    <div className="space-y-6">
      <MetricsGrid>
        <MetricCard
          label="Total Campaigns"
          value={formatNumber(marketing.totalCampaigns)}
          changePercent={null}
          icon={<Megaphone className="size-4" />}
        />
        <MetricCard
          label="Total Publications"
          value={formatNumber(marketing.totalPublications)}
          changePercent={null}
          icon={<Megaphone className="size-4" />}
        />
        <MetricCard
          label="Channels Used"
          value={formatNumber(marketing.channelBreakdown.length)}
          changePercent={null}
          icon={<BarChart3 className="size-4" />}
        />
        <MetricCard
          label="Successful Publications"
          value={formatNumber(marketing.channelBreakdown.reduce((sum, ch) => sum + ch.published, 0))}
          changePercent={null}
          icon={<Megaphone className="size-4" />}
        />
      </MetricsGrid>

      {marketing.channelBreakdown.length > 0 && (
        <ChannelBarChart data={marketing.channelBreakdown} title="Channel Performance" height={350} />
      )}

      {marketing.campaignPerformance.length > 0 && (
        <HorizontalBarChart
          data={marketing.campaignPerformance.map((c) => ({ name: c.name, value: c.publications }))}
          title="Publications by Campaign"
          height={Math.max(300, marketing.campaignPerformance.length * 40)}
          valueLabel="Publications"
        />
      )}
    </div>
  )
}
