/**
 * Phase 8 — CSV export utilities for analytics.
 *
 * Exports only the data the authenticated user can access.
 * Cost/margin columns are only included for manager roles.
 */

import type { AnalyticsSnapshot, ExportRow } from './types'

function escapeCsvField(value: string | number | null): string {
  if (value === null || value === undefined) return ''
  const str = String(value)
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

function rowsToCsv(rows: ExportRow[], headers: string[]): string {
  const lines = [headers.map(escapeCsvField).join(',')]
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvField(row[h])).join(','))
  }
  return lines.join('\n')
}

export function exportRevenueCsv(snapshot: AnalyticsSnapshot): string {
  const headers = ['Period', 'Revenue', 'Orders', 'Average Order Value']
  const rows: ExportRow[] = snapshot.revenue.revenueByPeriod.map((p) => ({
    Period: p.period,
    Revenue: p.revenue,
    Orders: p.orders,
    'Average Order Value': snapshot.revenue.totalOrders > 0
      ? Math.round((p.revenue / Math.max(p.orders, 1)) * 100) / 100
      : 0,
  }))
  return rowsToCsv(rows, headers)
}

export function exportProfitCsv(snapshot: AnalyticsSnapshot): string | null {
  if (!snapshot.isManager || !snapshot.profit) return null
  const headers = ['Product', 'Revenue', 'Cost', 'Margin', 'Margin %']
  const rows: ExportRow[] = snapshot.profit.profitByProduct.map((p) => ({
    Product: p.productName,
    Revenue: p.revenue,
    Cost: p.cost,
    Margin: p.margin,
    'Margin %': p.marginPercent !== null ? `${p.marginPercent.toFixed(1)}%` : null,
  }))
  return rowsToCsv(rows, headers)
}

export function exportSalesCsv(snapshot: AnalyticsSnapshot): string {
  const headers = ['Period', 'Order Count']
  const rows: ExportRow[] = snapshot.sales.orderVolumeByPeriod.map((p) => ({
    Period: p.period,
    'Order Count': p.count,
  }))
  return rowsToCsv(rows, headers)
}

export function exportInventoryCsv(snapshot: AnalyticsSnapshot): string {
  const headers = ['Product', 'Quantity', 'Status']
  const rows: ExportRow[] = snapshot.inventory.stockByProduct.map((p) => ({
    Product: p.productName,
    Quantity: p.quantity,
    Status: p.status,
  }))
  return rowsToCsv(rows, headers)
}

export function exportCustomerCsv(snapshot: AnalyticsSnapshot): string {
  const headers = ['Customer', 'Orders', 'Total Spend', 'Average Order Value']
  const rows: ExportRow[] = snapshot.customer.topCustomersByLifetimeValue.map((c) => ({
    Customer: c.name,
    Orders: c.orderCount,
    'Total Spend': c.totalSpend,
    'Average Order Value': c.averageOrderValue,
  }))
  return rowsToCsv(rows, headers)
}

export function exportMarketingCsv(snapshot: AnalyticsSnapshot): string {
  const headers = ['Campaign', 'Status', 'Publications', 'Channels']
  const rows: ExportRow[] = snapshot.marketing.campaignPerformance.map((c) => ({
    Campaign: c.name,
    Status: c.status,
    Publications: c.publications,
    Channels: c.channels.join(', '),
  }))
  return rowsToCsv(rows, headers)
}

export function generateExportFilename(section: string, businessName: string): string {
  const safeName = businessName.replace(/[^a-zA-Z0-9]/g, '_').toLowerCase()
  const date = new Date().toISOString().slice(0, 10)
  return `${safeName}_${section}_${date}.csv`
}
