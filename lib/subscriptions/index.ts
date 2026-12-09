export {
  assertWithinPlan,
  getActiveSubscription,
  getAiMessageCount,
  getChannelCount,
  getDefaultPlan,
  getPlanUsage,
  getSeatCount,
  limitFor,
  normalizePlan,
  normalizeSubscription,
  resolvePlanForBusiness,
  startOfMonthUtc,
} from './service'
export type { PlanGateDeps, PlanGateInput } from './service'

export type {
  Plan,
  PlanGateResult,
  PlanLimits,
  PlanUsage,
  ResolvedPlan,
  Subscription,
  SubscriptionResource,
  SubscriptionStatus,
} from './types'
