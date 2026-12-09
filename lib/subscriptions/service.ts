/**
 * Subscription resolution and plan gating (Phase 3.3).
 *
 * The gate answers one question: may this business perform this resource-
 * consuming action right now? It resolves the business's plan (live subscription
 * → default plan), counts current usage for the billing period, and compares.
 *
 * Fails closed for metered actions: database/catalog errors must not silently
 * remove a usage limit. The AI caller reports a temporary availability error.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { logger } from '@/lib/logger'

import type {
  Plan,
  PlanGateResult,
  PlanUsage,
  ResolvedPlan,
  Subscription,
  SubscriptionResource,
  SubscriptionStatus,
} from './types'

const PLAN_COLUMNS =
  'id, code, name, description, price_ngn, billing_interval, trial_days, is_default, sort_order, monthly_ai_messages, max_channels, max_team_seats'

const SUBSCRIPTION_COLUMNS =
  `id, status, cancel_at_period_end, plan_id, current_period_start, current_period_end, trial_ends_at, plans(${PLAN_COLUMNS})`

function toLimit(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : null
}

export function normalizePlan(row: Record<string, unknown>): Plan {
  return {
    id: String(row.id),
    code: String(row.code),
    name: String(row.name),
    description: (row.description as string | null) ?? null,
    priceNgn: Number(row.price_ngn ?? 0),
    billingInterval: (row.billing_interval as 'month' | 'year') ?? 'month',
    trialDays: Number(row.trial_days ?? 0),
    isDefault: Boolean(row.is_default),
    sortOrder: Number(row.sort_order ?? 0),
    limits: {
      monthlyAiMessages: toLimit(row.monthly_ai_messages),
      channels: toLimit(row.max_channels),
      teamSeats: toLimit(row.max_team_seats),
    },
  }
}

export function normalizeSubscription(row: Record<string, unknown>): Subscription {
  const nested = row.plans
  const plan = nested && typeof nested === 'object' ? normalizePlan(nested as Record<string, unknown>) : null

  return {
    id: String(row.id),
    status: row.status as SubscriptionStatus,
    cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
    planId: String(row.plan_id),
    currentPeriodStart: (row.current_period_start as string | null) ?? null,
    currentPeriodEnd: (row.current_period_end as string | null) ?? null,
    trialEndsAt: (row.trial_ends_at as string | null) ?? null,
    plan,
  }
}

/** Start of the current UTC calendar month — the fallback billing period. */
export function startOfMonthUtc(now: Date = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()
}

export async function getDefaultPlan(admin: SupabaseClient): Promise<Plan | null> {
  const { data, error } = await admin
    .from('plans')
    .select(PLAN_COLUMNS)
    .eq('is_default', true)
    .limit(1)
    .maybeSingle()

  if (error) throw error
  return data ? normalizePlan(data as Record<string, unknown>) : null
}

export async function getActiveSubscription(admin: SupabaseClient, businessId: string): Promise<Subscription | null> {
  const now = new Date().toISOString()
  const [paidResult, trialResult] = await Promise.all([
    admin
      .from('subscriptions')
      .select(SUBSCRIPTION_COLUMNS)
      .eq('business_id', businessId)
      .in('status', ['active', 'past_due'])
      .gt('current_period_end', now)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .from('subscriptions')
      .select(SUBSCRIPTION_COLUMNS)
      .eq('business_id', businessId)
      .eq('status', 'trialing')
      .gt('trial_ends_at', now)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ])

  if (paidResult.error) throw paidResult.error
  if (trialResult.error) throw trialResult.error
  const current = paidResult.data ?? trialResult.data
  return current ? normalizeSubscription(current as Record<string, unknown>) : null
}

/** Live subscription (with plan) if present, otherwise the default plan. */
export async function resolvePlanForBusiness(admin: SupabaseClient, businessId: string): Promise<ResolvedPlan> {
  const subscription = await getActiveSubscription(admin, businessId)
  if (subscription?.plan) return { plan: subscription.plan, subscription }
  if (subscription) {
    const defaultPlan = await getDefaultPlan(admin)
    return { plan: defaultPlan, subscription }
  }

  return { plan: await getDefaultPlan(admin), subscription: null }
}

function countOf(result: { count?: number | null; data?: unknown }): number {
  if (typeof result.count === 'number') return result.count
  return Array.isArray(result.data) ? result.data.length : 0
}

export async function getAiMessageCount(admin: SupabaseClient, businessId: string, since: string): Promise<number> {
  const result = await admin
    .from('ai_messages')
    .select('id', { count: 'exact', head: true })
    .eq('business_id', businessId)
    .eq('role', 'assistant')
    .gte('created_at', since)

  if (result.error) throw result.error
  return countOf(result as { count?: number | null; data?: unknown })
}

export async function getChannelCount(admin: SupabaseClient, businessId: string): Promise<number> {
  const result = await admin
    .from('channel_connections')
    .select('id', { count: 'exact', head: true })
    .eq('business_id', businessId)

  if (result.error) throw result.error
  return countOf(result as { count?: number | null; data?: unknown })
}

export async function getSeatCount(admin: SupabaseClient, businessId: string): Promise<number> {
  const result = await admin
    .from('business_members')
    .select('id', { count: 'exact', head: true })
    .eq('business_id', businessId)

  if (result.error) throw result.error
  return countOf(result as { count?: number | null; data?: unknown })
}

export async function getPlanUsage(
  admin: SupabaseClient,
  input: { businessId: string; since: string },
): Promise<PlanUsage> {
  const [aiMessages, channels, teamSeats] = await Promise.all([
    getAiMessageCount(admin, input.businessId, input.since),
    getChannelCount(admin, input.businessId),
    getSeatCount(admin, input.businessId),
  ])

  return { aiMessages, channels, teamSeats }
}

export function limitFor(plan: Plan, resource: SubscriptionResource): number | null {
  if (resource === 'ai_messages') return plan.limits.monthlyAiMessages
  if (resource === 'channels') return plan.limits.channels
  return plan.limits.teamSeats
}

function currentFor(usage: PlanUsage, resource: SubscriptionResource): number {
  if (resource === 'ai_messages') return usage.aiMessages
  if (resource === 'channels') return usage.channels
  return usage.teamSeats
}

function gateMessage(plan: Plan, resource: SubscriptionResource, limit: number): string {
  if (resource === 'ai_messages') {
    return `You've reached the ${plan.name} plan limit of ${limit} AI messages this month. Upgrade your plan to keep chatting.`
  }
  if (resource === 'channels') {
    return `The ${plan.name} plan allows ${limit} channel${limit === 1 ? '' : 's'}. Upgrade your plan to connect more.`
  }
  return `The ${plan.name} plan allows ${limit} team seat${limit === 1 ? '' : 's'}. Upgrade your plan to invite more people.`
}

export interface PlanGateDeps {
  resolvePlan: typeof resolvePlanForBusiness
  getUsage: typeof getPlanUsage
}

const defaultDeps: PlanGateDeps = {
  resolvePlan: resolvePlanForBusiness,
  getUsage: getPlanUsage,
}

export interface PlanGateInput {
  businessId: string
  resource: SubscriptionResource
  /** Billing-period start override (defaults to the subscription period, else month start). */
  since?: string
}

/**
 * Resolve the plan, count the resource usage for the current period, and decide
 * whether the business may proceed. Never throws.
 */
export async function assertWithinPlan(
  admin: SupabaseClient,
  input: PlanGateInput,
  deps: Partial<PlanGateDeps> = {},
): Promise<PlanGateResult> {
  const resolved: PlanGateDeps = { ...defaultDeps, ...deps }

  try {
    const { plan, subscription } = await resolved.resolvePlan(admin, input.businessId)

    if (!plan) {
      return {
        allowed: false,
        resource: input.resource,
        planCode: null,
        planName: null,
        limit: null,
        current: 0,
        reason: 'no_plan',
        message: 'This business does not have an active plan configured. Please contact support.',
      }
    }

    const since = input.since ?? subscription?.currentPeriodStart ?? startOfMonthUtc()
    const usage = await resolved.getUsage(admin, { businessId: input.businessId, since })
    const limit = limitFor(plan, input.resource)
    const current = currentFor(usage, input.resource)

    if (limit === null) {
      return { allowed: true, resource: input.resource, planCode: plan.code, planName: plan.name, limit: null, current }
    }

    const allowed = current < limit

    return {
      allowed,
      resource: input.resource,
      planCode: plan.code,
      planName: plan.name,
      limit,
      current,
      reason: allowed ? undefined : 'limit_reached',
      message: allowed ? undefined : gateMessage(plan, input.resource, limit),
    }
  } catch (error) {
    logger.warn('Plan gate check failed; denying metered request', {
      businessId: input.businessId,
      resource: input.resource,
      error: error instanceof Error ? error.message : 'unknown',
    })

    return {
      allowed: false,
      resource: input.resource,
      planCode: null,
      planName: null,
      limit: null,
      current: 0,
      reason: 'check_failed',
      message: 'We could not verify this plan right now. Please try again shortly.',
    }
  }
}
