/**
 * Phase 9 — Automation scheduler for scheduled_time_reached rules.
 *
 * Finds active rules with trigger_type = 'scheduled_time_reached' whose
 * next_run_at <= now, and dispatches them via the dispatch module.
 *
 * Called by the cron endpoint (Phase 9C) on each sweep tick.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { dispatchTriggerEvent } from './dispatch'
import { computeNextRunAt } from './lifecycle'
import type { TriggerType, AutomationSchedule } from './types'
import { isBusinessAvailable } from '@/lib/auth/tenant'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ScheduleSweepResult {
  dispatched: number
  rules: Array<{
    ruleId: string
    ruleName: string
    status: 'dispatched' | 'skipped' | 'error'
    error?: string
  }>
}

interface ScheduledRule {
  id: string
  name: string
  business_id: string
  schedule: AutomationSchedule | null
  next_run_at: string | null
}

// ---------------------------------------------------------------------------
// Scheduler sweep
// ---------------------------------------------------------------------------

export async function sweepScheduledRules(
  supabase: SupabaseClient,
): Promise<ScheduleSweepResult> {
  const now = new Date()
  const result: ScheduleSweepResult = { dispatched: 0, rules: [] }

  const { data: rules, error: rulesError } = await supabase
    .from('automation_rules')
    .select('id, name, business_id, schedule, next_run_at')
    .eq('status', 'active')
    .eq('trigger_type', 'scheduled_time_reached')
    .not('next_run_at', 'is', null)
    .lte('next_run_at', now.toISOString())
    .order('next_run_at', { ascending: true })
    .limit(50)

  if (rulesError || !rules || rules.length === 0) {
    return result
  }

  for (const rule of rules as ScheduledRule[]) {
    try {
      if (!(await isBusinessAvailable(supabase, rule.business_id))) {
        result.rules.push({
          ruleId: rule.id,
          ruleName: rule.name,
          status: 'skipped',
          error: 'Business workspace is unavailable.',
        })
        continue
      }

      const schedule = rule.schedule
      if (!schedule) {
        result.rules.push({
          ruleId: rule.id,
          ruleName: rule.name,
          status: 'skipped',
          error: 'Rule has no schedule configuration.',
        })
        continue
      }

      await dispatchTriggerEvent({
        supabase,
        businessId: rule.business_id,
        triggerType: 'scheduled_time_reached' as TriggerType,
        entityId: rule.id,
        entityType: 'automation_rule',
        context: {
          ruleId: rule.id,
          ruleName: rule.name,
          scheduleType: schedule.interval_hours ? 'recurring' : 'one_time',
          scheduledAt: rule.next_run_at,
        },
        source: 'schedule',
      })

      result.dispatched++
      result.rules.push({
        ruleId: rule.id,
        ruleName: rule.name,
        status: 'dispatched',
      })

      // Compute and persist next_run_at
      await updateNextRunAt(supabase, rule, now)
    } catch (error) {
      result.rules.push({
        ruleId: rule.id,
        ruleName: rule.name,
        status: 'error',
        error: error instanceof Error ? error.message : 'Unexpected scheduling error',
      })
    }
  }

  return result
}

// ---------------------------------------------------------------------------
// Next-run computation
// ---------------------------------------------------------------------------

async function updateNextRunAt(
  supabase: SupabaseClient,
  rule: ScheduledRule,
  firedAt: Date,
): Promise<void> {
  const schedule = rule.schedule
  if (!schedule) return

  // If no time_of_day and no interval_hours, it's a one-time schedule
  const isOneTime = !schedule.interval_hours && !schedule.time_of_day

  if (isOneTime) {
    await supabase
      .from('automation_rules')
      .update({ next_run_at: null, updated_at: new Date().toISOString() })
      .eq('id', rule.id)
      .eq('business_id', rule.business_id)
    return
  }

  const nextRunAt = computeNextRunAt(schedule, firedAt)
  if (!nextRunAt) {
    await supabase
      .from('automation_rules')
      .update({ next_run_at: null, updated_at: new Date().toISOString() })
      .eq('id', rule.id)
      .eq('business_id', rule.business_id)
    return
  }

  await supabase
    .from('automation_rules')
    .update({
      next_run_at: nextRunAt.toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', rule.id)
    .eq('business_id', rule.business_id)
}
