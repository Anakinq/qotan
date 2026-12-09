/**
 * Subscription domain types (Phase 3.3).
 *
 * A business always resolves to exactly one plan: its live `subscriptions` row
 * when present, otherwise the configured default plan. `null` on a limit means
 * "unlimited".
 */

export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'cancelled' | 'expired'

export type SubscriptionResource = 'ai_messages' | 'channels' | 'team_seats'

export interface PlanLimits {
  /** Assistant turns per billing period. null = unlimited. */
  monthlyAiMessages: number | null
  /** Channel connections. null = unlimited. */
  channels: number | null
  /** Team members. null = unlimited. */
  teamSeats: number | null
}

export interface Plan {
  id: string
  code: string
  name: string
  description: string | null
  priceNgn: number
  billingInterval: 'month' | 'year'
  trialDays: number
  isDefault: boolean
  sortOrder: number
  limits: PlanLimits
}

export interface Subscription {
  id: string
  status: SubscriptionStatus
  cancelAtPeriodEnd: boolean
  planId: string
  currentPeriodStart: string | null
  currentPeriodEnd: string | null
  trialEndsAt: string | null
  plan: Plan | null
}

export interface ResolvedPlan {
  plan: Plan | null
  subscription: Subscription | null
}

export interface PlanUsage {
  aiMessages: number
  channels: number
  teamSeats: number
}

export interface PlanGateResult {
  allowed: boolean
  resource: SubscriptionResource
  planCode: string | null
  planName: string | null
  limit: number | null
  current: number
  reason?: 'limit_reached' | 'no_plan' | 'check_failed'
  /** Friendly, user-safe message when `allowed` is false. */
  message?: string
}
