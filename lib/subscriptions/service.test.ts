import { describe, expect, it, vi } from 'vitest'

import { createFakeSupabase, type FakeDatabase } from '../../tests/helpers/fake-supabase-actions'

import {
  assertWithinPlan,
  getActiveSubscription,
  getPlanUsage,
  limitFor,
  normalizePlan,
  normalizeSubscription,
  resolvePlanForBusiness,
  startOfMonthUtc,
} from './service'

function planRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'plan-starter',
    code: 'starter',
    name: 'Starter',
    description: 'For a single shop.',
    price_ngn: 15000,
    billing_interval: 'month',
    trial_days: 0,
    is_default: false,
    sort_order: 1,
    monthly_ai_messages: 3,
    max_channels: 2,
    max_team_seats: 3,
    ...overrides,
  }
}

function db(overrides: Partial<FakeDatabase> = {}): FakeDatabase {
  return {
    action_requests: [],
    plans: [planRow({ id: 'plan-free', code: 'free_trial', name: 'Free Trial', price_ngn: 0, is_default: true, monthly_ai_messages: 5, max_channels: 1, max_team_seats: 1 })],
    subscriptions: [],
    ai_messages: [],
    channel_connections: [],
    business_members: [],
    ...overrides,
  }
}

describe('normalizePlan', () => {
  it('maps snake_case columns and null limits to the domain shape', () => {
    const plan = normalizePlan(planRow({ monthly_ai_messages: null }))
    expect(plan).toMatchObject({
      id: 'plan-starter',
      code: 'starter',
      priceNgn: 15000,
      billingInterval: 'month',
      limits: { monthlyAiMessages: null, channels: 2, teamSeats: 3 },
    })
  })
})

describe('normalizeSubscription', () => {
  it('embeds the nested plan', () => {
    const sub = normalizeSubscription({
      id: 'sub-1',
      status: 'active',
      plan_id: 'plan-starter',
      plans: planRow(),
    })
    expect(sub.plan?.code).toBe('starter')
  })
})

describe('getActiveSubscription / resolvePlanForBusiness', () => {
  it('prefers the live subscription plan', async () => {
    const admin = createFakeSupabase(
      db({
        subscriptions: [
          { id: 'sub-1', business_id: 'b-1', plan_id: 'plan-starter', status: 'active', created_at: '2026-07-02T00:00:00Z', current_period_start: '2026-07-01T00:00:00Z', current_period_end: '2999-01-01T00:00:00.000Z', plans: planRow() },
        ],
      }),
    )

    const sub = await getActiveSubscription(admin, 'b-1')
    expect(sub?.status).toBe('active')

    const resolved = await resolvePlanForBusiness(admin, 'b-1')
    expect(resolved.plan?.code).toBe('starter')
    expect(resolved.subscription?.id).toBe('sub-1')
  })

  it('falls back to the default plan when there is no subscription', async () => {
    const admin = createFakeSupabase(db())
    const resolved = await resolvePlanForBusiness(admin, 'b-1')
    expect(resolved.plan?.code).toBe('free_trial')
    expect(resolved.subscription).toBeNull()
  })

  it('ignores cancelled/expired subscriptions', async () => {
    const admin = createFakeSupabase(
      db({ subscriptions: [
        { id: 'sub-cancelled', business_id: 'b-1', plan_id: 'plan-starter', status: 'cancelled', created_at: '2026-07-02T00:00:00Z', plans: planRow() },
        { id: 'sub-expired-trial', business_id: 'b-1', plan_id: 'plan-starter', status: 'trialing', trial_ends_at: '2020-01-01T00:00:00.000Z', created_at: '2026-07-01T00:00:00Z', plans: planRow() },
        { id: 'sub-expired-paid', business_id: 'b-1', plan_id: 'plan-starter', status: 'active', current_period_end: '2020-01-01T00:00:00.000Z', created_at: '2026-06-30T00:00:00Z', plans: planRow() },
      ] }),
    )
    expect(await getActiveSubscription(admin, 'b-1')).toBeNull()
  })

  it('keeps an active subscription until its paid period ends', async () => {
    const admin = createFakeSupabase(db({ subscriptions: [{
      id: 'sub-current',
      business_id: 'b-1',
      plan_id: 'plan-starter',
      status: 'active',
      current_period_end: '2999-01-01T00:00:00.000Z',
      created_at: '2026-07-01T00:00:00Z',
      plans: planRow(),
    }] }))
    expect((await getActiveSubscription(admin, 'b-1'))?.id).toBe('sub-current')
  })
})

describe('getPlanUsage', () => {
  it('counts assistant messages in the period plus channels and seats', async () => {
    const admin = createFakeSupabase(
      db({
        ai_messages: [
          { id: 'm1', business_id: 'b-1', role: 'assistant', created_at: '2026-07-10T00:00:00Z' },
          { id: 'm2', business_id: 'b-1', role: 'assistant', created_at: '2026-07-11T00:00:00Z' },
          { id: 'm3', business_id: 'b-1', role: 'user', created_at: '2026-07-11T00:00:00Z' },
          { id: 'm4', business_id: 'b-1', role: 'assistant', created_at: '2026-06-01T00:00:00Z' },
          { id: 'm5', business_id: 'b-2', role: 'assistant', created_at: '2026-07-11T00:00:00Z' },
        ],
        channel_connections: [
          { id: 'c1', business_id: 'b-1' },
          { id: 'c2', business_id: 'b-1' },
          { id: 'c3', business_id: 'b-2' },
        ],
        business_members: [
          { id: 's1', business_id: 'b-1' },
          { id: 's2', business_id: 'b-2' },
        ],
      }),
    )

    const usage = await getPlanUsage(admin, { businessId: 'b-1', since: '2026-07-01T00:00:00Z' })
    expect(usage).toEqual({ aiMessages: 2, channels: 2, teamSeats: 1 })
  })
})

describe('assertWithinPlan', () => {
  function gated(aiMessages: number, channels = 0, seats = 0) {
    return createFakeSupabase(
      db({
        subscriptions: [
          { id: 'sub-1', business_id: 'b-1', plan_id: 'plan-starter', status: 'active', created_at: '2026-07-02T00:00:00Z', current_period_start: '2026-07-01T00:00:00Z', current_period_end: '2999-01-01T00:00:00.000Z', plans: planRow() },
        ],
        ai_messages: Array.from({ length: aiMessages }, (_, i) => ({ id: `m${i}`, business_id: 'b-1', role: 'assistant', created_at: '2026-07-10T00:00:00Z' })),
        channel_connections: Array.from({ length: channels }, (_, i) => ({ id: `c${i}`, business_id: 'b-1' })),
        business_members: Array.from({ length: seats }, (_, i) => ({ id: `s${i}`, business_id: 'b-1' })),
      }),
    )
  }

  it('allows when usage is below the limit', async () => {
    const result = await assertWithinPlan(gated(2), { businessId: 'b-1', resource: 'ai_messages' })
    expect(result.allowed).toBe(true)
    expect(result).toMatchObject({ planCode: 'starter', limit: 3, current: 2 })
  })

  it('denies with a friendly message at the limit', async () => {
    const result = await assertWithinPlan(gated(3), { businessId: 'b-1', resource: 'ai_messages' })
    expect(result.allowed).toBe(false)
    expect(result.reason).toBe('limit_reached')
    expect(result.message).toMatch(/Starter plan limit of 3 AI messages/)
  })

  it('gates channels and seats independently', async () => {
    await expect(assertWithinPlan(gated(0, 2), { businessId: 'b-1', resource: 'channels' })).resolves.toMatchObject({ allowed: false, limit: 2 })
    await expect(assertWithinPlan(gated(0, 0, 3), { businessId: 'b-1', resource: 'team_seats' })).resolves.toMatchObject({ allowed: false, limit: 3 })
  })

  it('reports the plan name in the limit message for channels', async () => {
    const result = await assertWithinPlan(gated(0, 2), { businessId: 'b-1', resource: 'channels' })
    expect(result.message).toMatch(/Starter plan allows 2 channels/)
  })

  it('treats a null limit as unlimited', async () => {
    const admin = createFakeSupabase(
      db({
        subscriptions: [
          { id: 'sub-1', business_id: 'b-1', plan_id: 'plan-starter', status: 'active', created_at: '2026-07-02T00:00:00Z', current_period_end: '2999-01-01T00:00:00.000Z', plans: planRow({ monthly_ai_messages: null }) },
        ],
        ai_messages: [{ id: 'm1', business_id: 'b-1', role: 'assistant', created_at: '2026-07-10T00:00:00Z' }],
      }),
    )
    const result = await assertWithinPlan(admin, { businessId: 'b-1', resource: 'ai_messages' })
    expect(result.allowed).toBe(true)
    expect(result.limit).toBeNull()
  })

  it('fails closed when the plan lookup throws', async () => {
    const admin = createFakeSupabase(db())
    const result = await assertWithinPlan(admin, { businessId: 'b-1', resource: 'ai_messages' }, {
      resolvePlan: vi.fn(async () => {
        throw new Error('db down')
      }),
    })
    expect(result).toMatchObject({ allowed: false, reason: 'check_failed' })
    expect(result.message).toMatch(/could not verify this plan/i)
  })

  it('fails closed when usage cannot be counted', async () => {
    const admin = createFakeSupabase(db())
    const result = await assertWithinPlan(admin, { businessId: 'b-1', resource: 'ai_messages' }, {
      resolvePlan: vi.fn(async () => ({
        plan: normalizePlan(planRow()),
        subscription: null,
      })),
      getUsage: vi.fn(async () => {
        throw new Error('usage query unavailable')
      }),
    })
    expect(result).toMatchObject({ allowed: false, reason: 'check_failed' })
  })

  it('fails closed when no plan exists at all', async () => {
    const admin = createFakeSupabase({ action_requests: [], plans: [], ai_messages: [], channel_connections: [], business_members: [] })
    const result = await assertWithinPlan(admin, { businessId: 'b-1', resource: 'ai_messages' })
    expect(result).toMatchObject({ allowed: false, reason: 'no_plan' })
  })
})

describe('limitFor / startOfMonthUtc', () => {
  it('maps resources to plan limits', () => {
    const plan = normalizePlan(planRow())
    expect(limitFor(plan, 'ai_messages')).toBe(3)
    expect(limitFor(plan, 'channels')).toBe(2)
    expect(limitFor(plan, 'team_seats')).toBe(3)
  })

  it('returns the first instant of the UTC month', () => {
    expect(startOfMonthUtc(new Date('2026-07-15T12:34:00Z'))).toBe('2026-07-01T00:00:00.000Z')
  })
})
