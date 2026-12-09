import type { SupabaseClient } from '@supabase/supabase-js'

const SUBSCRIPTION_COLUMNS =
  'id, status, cancel_at_period_end, current_period_end, plans(name,code)'

export interface BusinessSubscription {
  id: string
  status: string
  cancelAtPeriodEnd: boolean
  currentPeriodEnd: string
  plan: { name: string; code: string } | null
}

export type CancellationResult =
  | { ok: true; changed: boolean; subscription: BusinessSubscription }
  | { ok: false; reason: 'no_active_paid_subscription' | 'concurrent_change' }

function normalize(row: Record<string, unknown>): BusinessSubscription {
  const nestedPlan = row.plans
  const plan = nestedPlan && typeof nestedPlan === 'object'
    ? nestedPlan as Record<string, unknown>
    : null
  return {
    id: String(row.id),
    status: String(row.status),
    cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
    currentPeriodEnd: String(row.current_period_end),
    plan: plan ? { name: String(plan.name), code: String(plan.code) } : null,
  }
}

async function findCurrentPaidSubscription(
  admin: SupabaseClient,
  businessId: string,
  now: Date,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await admin
    .from('subscriptions')
    .select(SUBSCRIPTION_COLUMNS)
    .eq('business_id', businessId)
    .eq('status', 'active')
    .gt('current_period_end', now.toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) throw error
  return data as Record<string, unknown> | null
}

/** Returns the current paid period only; trials and expired rows are not cancellable here. */
export async function getCurrentPaidSubscription(
  admin: SupabaseClient,
  businessId: string,
  now: Date = new Date(),
): Promise<BusinessSubscription | null> {
  const row = await findCurrentPaidSubscription(admin, businessId, now)
  return row ? normalize(row) : null
}

async function setCancellationAtPeriodEnd(
  admin: SupabaseClient,
  businessId: string,
  shouldCancel: boolean,
  now: Date,
): Promise<CancellationResult> {
  const current = await findCurrentPaidSubscription(admin, businessId, now)
  if (!current) return { ok: false, reason: 'no_active_paid_subscription' }

  const currentFlag = Boolean(current.cancel_at_period_end)
  if (currentFlag === shouldCancel) {
    return { ok: true, changed: false, subscription: normalize(current) }
  }

  const { data, error } = await admin
    .from('subscriptions')
    .update({ cancel_at_period_end: shouldCancel })
    .eq('id', String(current.id))
    .eq('business_id', businessId)
    .eq('status', 'active')
    .eq('cancel_at_period_end', currentFlag)
    .gt('current_period_end', now.toISOString())
    .select(SUBSCRIPTION_COLUMNS)
    .maybeSingle()

  if (error) throw error
  if (data) return { ok: true, changed: true, subscription: normalize(data as Record<string, unknown>) }

  // Another request may have made this same change after our read.
  const latest = await findCurrentPaidSubscription(admin, businessId, now)
  if (latest && Boolean(latest.cancel_at_period_end) === shouldCancel) {
    return { ok: true, changed: false, subscription: normalize(latest) }
  }
  return { ok: false, reason: 'concurrent_change' }
}

export function scheduleSubscriptionCancellation(
  admin: SupabaseClient,
  businessId: string,
  now: Date = new Date(),
): Promise<CancellationResult> {
  return setCancellationAtPeriodEnd(admin, businessId, true, now)
}

export function undoSubscriptionCancellation(
  admin: SupabaseClient,
  businessId: string,
  now: Date = new Date(),
): Promise<CancellationResult> {
  return setCancellationAtPeriodEnd(admin, businessId, false, now)
}
