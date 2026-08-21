/**
 * Phase 9 — Business Automation & AI Operations types.
 */

export type AutomationStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'active'
  | 'paused'
  | 'disabled'
  | 'archived'

export type AutomationRunStatus =
  | 'queued'
  | 'processing'
  | 'succeeded'
  | 'failed'
  | 'skipped'

export type TriggerType =
  | 'customer.created'
  | 'order.created'
  | 'order.completed'
  | 'order.cancelled'
  | 'payment.succeeded'
  | 'payment.failed'
  | 'inventory.low_stock'
  | 'campaign.published'
  | 'scheduled_time_reached'
  | 'conversation.created'
  | 'conversation.escalated'
  | 'conversation.resolved'
  | 'message.received'
  | 'message.sent'

export type AutomationActionType =
  | 'send_message'
  | 'publish_content'
  | 'notify_staff'
  | 'assign_conversation'
  | 'close_conversation'
  | 'escalate_conversation'

export interface AutomationCondition {
  field: string
  operator:
    | 'equals'
    | 'not_equals'
    | 'greater_than'
    | 'less_than'
    | 'contains'
    | 'in'
  value: unknown
}

export interface AutomationAction {
  type: AutomationActionType
  params: Record<string, unknown>
}

export interface AutomationSchedule {
  interval_hours?: number
  time_of_day?: string
  day_of_week?: string
  timezone?: string
}

export interface AutomationRule {
  id: string
  business_id: string
  name: string
  description: string | null
  trigger_type: TriggerType
  conditions: AutomationCondition[]
  actions: AutomationAction[]
  schedule: AutomationSchedule | null
  status: AutomationStatus
  rejection_reason: string | null
  created_by: string | null
  approved_by: string | null
  approved_at: string | null
  updated_by: string | null
  last_run_at: string | null
  next_run_at: string | null
  run_count: number
  created_at: string
  updated_at: string
}

export interface ActionResultRecord {
  action_type: AutomationActionType
  status: 'succeeded' | 'failed' | 'skipped'
  result?: Record<string, unknown>
  error?: { code: string; message: string }
}

export interface AutomationRun {
  id: string
  business_id: string
  rule_id: string
  trigger_type: TriggerType
  trigger_event_id: string
  entity_type: string | null
  entity_id: string | null
  status: AutomationRunStatus
  action_results: ActionResultRecord[]
  attempt_count: number
  claimed_at: string | null
  failed_at: string | null
  succeeded_at: string | null
  last_error: { code: string; message: string; retryable: boolean } | null
  idempotency_key: string
  execution_depth: number
  source: 'event' | 'schedule' | 'manual' | 'automation'
  created_at: string
  updated_at: string
}

export interface AutomationNotification {
  id: string
  business_id: string
  title: string
  message: string
  rule_id: string | null
  run_id: string | null
  read: boolean
  created_at: string
}

export interface AutomationEvent {
  triggerType: TriggerType
  businessId: string
  entityId: string
  entityType: string
  context: Record<string, unknown>
  source?: 'event' | 'schedule' | 'manual' | 'automation'
  executionDepth?: number
  originatingRuleId?: string
}

export interface AutomationSuggestion {
  name: string
  description: string
  triggerType: TriggerType
  conditions: AutomationCondition[]
  actions: AutomationAction[]
  reason: string
}
