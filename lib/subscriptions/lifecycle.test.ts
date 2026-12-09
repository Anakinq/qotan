import { describe, expect, it } from 'vitest'

import { createFakeSupabase } from '../../tests/helpers/fake-supabase-actions'
import { getCurrentPaidSubscription, scheduleSubscriptionCancellation, undoSubscriptionCancellation } from './lifecycle'

const now = new Date('2026-07-15T12:00:00.000Z')

function subscription(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sub-1',
    business_id: 'business-1',
    status: 'active',
    cancel_at_period_end: false,
    current_period_end: '2026-08-15T12:00:00.000Z',
    created_at: '2026-07-01T00:00:00.000Z',
    plans: { name: 'Starter', code: 'starter' },
    ...overrides,
  }
}

describe('subscription cancellation lifecycle', () => {
  it('schedules cancellation without ending access or changing paid status', async () => {
    const row = subscription()
    const database = { action_requests: [], subscriptions: [row] }
    const admin = createFakeSupabase(database)

    const result = await scheduleSubscriptionCancellation(admin, 'business-1', now)

    expect(result).toMatchObject({
      ok: true,
      changed: true,
      subscription: { status: 'active', cancelAtPeriodEnd: true, currentPeriodEnd: row.current_period_end },
    })
    expect(database.subscriptions[0].status).toBe('active')
    expect(database.subscriptions[0].cancel_at_period_end).toBe(true)
  })

  it('does not expose or update another tenant subscription', async () => {
    const row = subscription({ business_id: 'business-2' })
    const admin = createFakeSupabase({ action_requests: [], subscriptions: [row] })

    await expect(getCurrentPaidSubscription(admin, 'business-1', now)).resolves.toBeNull()
    await expect(scheduleSubscriptionCancellation(admin, 'business-1', now)).resolves.toEqual({
      ok: false,
      reason: 'no_active_paid_subscription',
    })
    expect(row.cancel_at_period_end).toBe(false)
  })

  it('only offers cancellation during an active paid period', async () => {
    const trial = subscription({ status: 'trialing' })
    const expired = subscription({ id: 'sub-expired', current_period_end: '2026-07-01T00:00:00.000Z' })
    const database = { action_requests: [], subscriptions: [trial, expired] }
    const admin = createFakeSupabase(database)

    await expect(scheduleSubscriptionCancellation(admin, 'business-1', now)).resolves.toMatchObject({
      ok: false,
      reason: 'no_active_paid_subscription',
    })
    expect(database.subscriptions.map((row) => row.cancel_at_period_end)).toEqual([false, false])
  })

  it('can undo a scheduled end and treats repeated cancellation as idempotent', async () => {
    const row = subscription({ cancel_at_period_end: true })
    const database = { action_requests: [], subscriptions: [row] }
    const admin = createFakeSupabase(database)

    await expect(scheduleSubscriptionCancellation(admin, 'business-1', now)).resolves.toMatchObject({
      ok: true,
      changed: false,
      subscription: { cancelAtPeriodEnd: true },
    })
    const result = await undoSubscriptionCancellation(admin, 'business-1', now)

    expect(result).toMatchObject({ ok: true, changed: true, subscription: { cancelAtPeriodEnd: false, status: 'active' } })
    expect(database.subscriptions[0].status).toBe('active')
  })
})
