import { describe, expect, it } from 'vitest'

import {
  buildPlatformDashboardAlerts,
  getPlatformDashboardAlerts,
  type PlatformDashboardAlertData,
} from './dashboard-alerts'

function alertData(overrides: Partial<PlatformDashboardAlertData> = {}): PlatformDashboardAlertData {
  return {
    aiFailures: { available: true, count: 0 },
    automationFailures: { available: true, count: 0 },
    staleQueuedRuns: { available: true, count: 0 },
    staleProcessingRuns: { available: true, count: 0 },
    staleWebhookFailures: { available: true, count: 0 },
    aiUsage: {
      available: true,
      sampleCount: 2,
      totalTokens: 700,
      unknownTokenRows: 0,
      truncated: false,
      warningThreshold: null,
    },
    ...overrides,
  }
}

describe('platform dashboard alerts', () => {
  it('surfaces provider, automation, and stale webhook failures from their recorded counts', () => {
    const alerts = buildPlatformDashboardAlerts(alertData({
      aiFailures: { available: true, count: 2 },
      automationFailures: { available: true, count: 1 },
      staleProcessingRuns: { available: true, count: 3 },
      staleWebhookFailures: { available: true, count: 4 },
    }))

    expect(alerts.map(({ id }) => id)).toEqual(expect.arrayContaining([
      'ai-failures',
      'automation-failures',
      'stale-processing-runs',
      'webhook-failures',
    ]))
    expect(alerts.find(({ id }) => id === 'ai-failures')?.detail).toContain('2 failed provider request(s)')
    expect(alerts.find(({ id }) => id === 'webhook-failures')?.detail).toContain('4 unprocessed')
  })

  it('reports absent or failed usage data instead of treating it as zero cost', () => {
    const noRows = buildPlatformDashboardAlerts(alertData({
      aiUsage: {
        available: true,
        sampleCount: 0,
        totalTokens: 0,
        unknownTokenRows: 0,
        truncated: false,
        warningThreshold: 10_000,
      },
    }))
    const unavailable = buildPlatformDashboardAlerts(alertData({
      aiUsage: {
        available: false,
        sampleCount: 0,
        totalTokens: 0,
        unknownTokenRows: 0,
        truncated: false,
        warningThreshold: null,
      },
    }))

    expect(noRows.find(({ id }) => id === 'ai-usage-missing')?.detail).toContain('no cost has been inferred')
    expect(unavailable.find(({ id }) => id === 'ai-usage-unavailable')?.detail).toContain('could not be read')
  })

  it('warns at a configured token threshold without blocking replies or relying on estimated dollars', () => {
    const alerts = buildPlatformDashboardAlerts(alertData({
      aiUsage: {
        available: true,
        sampleCount: 2,
        totalTokens: 10_000,
        unknownTokenRows: 0,
        truncated: false,
        warningThreshold: 10_000,
      },
    }))
    const warning = alerts.find(({ id }) => id === 'ai-usage-threshold')

    expect(warning?.severity).toBe('warning')
    expect(warning?.detail).toContain('Customer replies are never blocked')
    expect(warning?.detail).toContain('USD estimates are excluded')
  })

  it('does not claim the usage is below threshold when token data is incomplete or truncated', () => {
    const alerts = buildPlatformDashboardAlerts(alertData({
      aiUsage: {
        available: true,
        sampleCount: 5000,
        totalTokens: 100,
        unknownTokenRows: 2,
        truncated: true,
        warningThreshold: 10_000,
      },
    }))

    expect(alerts.find(({ id }) => id === 'ai-usage-incomplete')?.detail).toContain('partial count')
    expect(alerts.some(({ id }) => id === 'ai-usage-within-threshold')).toBe(false)
  })

  it('marks failed metric queries unavailable rather than showing healthy zeroes', () => {
    const alerts = buildPlatformDashboardAlerts(alertData({
      aiFailures: { available: false, count: null },
      staleWebhookFailures: { available: false, count: null },
    }))

    expect(alerts.some(({ id }) => id === 'ai-failures-unavailable')).toBe(true)
    expect(alerts.some(({ id }) => id === 'webhook-failures-unavailable')).toBe(true)
  })

  it('reads failure counts and provider-reported token totals from their supporting tables', async () => {
    const tables: string[] = []
    const client = {
      from(table: string) {
        tables.push(table)
        const filters: Record<string, unknown> = {}
        const query = {
          select: () => query,
          eq: (column: string, value: unknown) => {
            filters[column] = value
            return query
          },
          gte: (column: string, value: unknown) => {
            filters[`gte:${column}`] = value
            return query
          },
          lt: (column: string, value: unknown) => {
            filters[`lt:${column}`] = value
            return query
          },
          not: () => query,
          limit: () => query,
          then: (resolve: (result: unknown) => unknown, reject: (error: unknown) => unknown) => {
            let result: unknown
            if (table === 'ai_request_logs' && !filters.status) {
              result = { data: [{ total_tokens: 1200 }], error: null }
            } else if (table === 'ai_request_logs') {
              result = { count: 1, error: null }
            } else if (table === 'platform_subscription_events') {
              result = { count: 1, error: null }
            } else {
              result = { count: filters.status === 'processing' ? 2 : 0, error: null }
            }
            return Promise.resolve(result).then(resolve, reject)
          },
        }
        return query
      },
    } as never

    const alerts = await getPlatformDashboardAlerts(
      client,
      { AI_USAGE_WARNING_TOKENS: '1000' },
      Date.UTC(2026, 11, 9),
    )

    expect(tables).toContain('ai_request_logs')
    expect(tables).toContain('automation_runs')
    expect(tables).toContain('platform_subscription_events')
    expect(alerts.map(({ id }) => id)).toEqual(expect.arrayContaining([
      'ai-failures',
      'stale-processing-runs',
      'webhook-failures',
      'ai-usage-threshold',
    ]))
  })
})
