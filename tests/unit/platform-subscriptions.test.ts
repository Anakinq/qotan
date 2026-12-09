import { describe, expect, it } from 'vitest'

import { summarizeSubscriptions, type SubscriptionSummaryRow } from '@/lib/platform/queries'

function row(overrides: Partial<SubscriptionSummaryRow> = {}): SubscriptionSummaryRow {
  return {
    status: 'active',
    planCode: 'starter',
    planName: 'Starter',
    priceNgn: 15000,
    businessId: 'b-1',
    businessName: 'Acme',
    currentPeriodEnd: '2026-08-01T00:00:00Z',
    ...overrides,
  }
}

describe('summarizeSubscriptions', () => {
  it('returns zeros for no subscriptions', () => {
    expect(summarizeSubscriptions([])).toEqual({ mrrNgn: 0, active: 0, trials: 0, pastDue: 0, byPlan: [] })
  })

  it('counts MRR from active subscriptions only', () => {
    const summary = summarizeSubscriptions([
      row(),
      row({ status: 'active', planCode: 'growth', planName: 'Growth', priceNgn: 45000 }),
      row({ status: 'trialing', planCode: 'free_trial', planName: 'Free Trial', priceNgn: 0 }),
      row({ status: 'past_due', businessId: 'b-2' }),
    ])

    expect(summary.mrrNgn).toBe(60000)
    expect(summary.active).toBe(2)
    expect(summary.trials).toBe(1)
    expect(summary.pastDue).toBe(1)
  })

  it('rolls subscribers up by plan, sorted by price', () => {
    const summary = summarizeSubscriptions([
      row(),
      row({ businessId: 'b-2' }),
      row({ status: 'trialing', planCode: 'free_trial', planName: 'Free Trial', priceNgn: 0 }),
    ])

    expect(summary.byPlan).toEqual([
      { code: 'free_trial', name: 'Free Trial', priceNgn: 0, count: 1, mrr: 0 },
      { code: 'starter', name: 'Starter', priceNgn: 15000, count: 2, mrr: 30000 },
    ])
  })

  it('groups rows without a plan under "unknown"', () => {
    const summary = summarizeSubscriptions([row({ planCode: null, planName: null, priceNgn: 0 })])
    expect(summary.byPlan[0]).toMatchObject({ code: 'unknown', name: 'Unknown' })
  })
})
