/**
 * Phase 9 — Automation event dispatch.
 *
 * Central orchestrator: given a trigger event, finds matching active rules,
 * evaluates conditions, checks idempotency, claims the run, and executes actions.
 *
 * Loop prevention: execution_depth is read from the incoming context; self-
 * triggers are filtered by originated_rule_ids. Both are enforced here.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import type { TriggerType, AutomationCondition, AutomationAction } from './types'
import { MAX_EXECUTION_DEPTH } from './constants'
import { evaluateConditions } from './conditions'
import {
  buildEventIdempotencyKey,
  buildScheduleIdempotencyKey,
  buildInventoryIdempotencyKey,
} from './idempotency'
import { executeActions } from './actions'
import { incrementRunCount, markRunSucceeded, markRunFailed } from './store'
import { isBusinessAvailable } from '@/lib/auth/tenant'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DispatchContext {
  supabase: SupabaseClient
  businessId: string
  triggerType: TriggerType
  entityId: string
  entityType?: string
  context: Record<string, unknown>
  executionDepth?: number
  originatedRuleIds?: string[]
  source?: 'event' | 'schedule' | 'manual' | 'automation'
}

export interface DispatchResult {
  matchingRules: number
  runsCreated: number
  runsSucceeded: number
  runsFailed: number
  runs: Array<{
    ruleId: string
    ruleName: string
    runId: string
    status: 'succeeded' | 'failed' | 'skipped'
    error?: string
  }>
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

export async function dispatchTriggerEvent(
  params: DispatchContext,
): Promise<DispatchResult> {
  const {
    supabase,
    businessId,
    triggerType,
    entityId,
    entityType,
    context,
    executionDepth = 0,
    originatedRuleIds = [],
    source = 'event',
  } = params

  const result: DispatchResult = {
    matchingRules: 0,
    runsCreated: 0,
    runsSucceeded: 0,
    runsFailed: 0,
    runs: [],
  }

  if (executionDepth >= MAX_EXECUTION_DEPTH) {
    return result
  }

  if (!(await isBusinessAvailable(supabase, businessId))) {
    return result
  }

  // 1. Find all active rules for this business + trigger type
  const { data: rules, error: rulesError } = await supabase
    .from('automation_rules')
    .select('id, name, conditions, actions')
    .eq('business_id', businessId)
    .eq('trigger_type', triggerType)
    .eq('status', 'active')

  if (rulesError || !rules || rules.length === 0) {
    return result
  }

  const matchingRules = rules as Array<{
    id: string
    name: string
    conditions: AutomationCondition[]
    actions: AutomationAction[]
  }>

  result.matchingRules = matchingRules.length

  for (const rule of matchingRules) {
    // 2. Self-trigger guard
    if (originatedRuleIds.includes(rule.id)) {
      continue
    }

    // 3. Evaluate conditions
    if (!evaluateConditions(rule.conditions, context)) {
      continue
    }

    // 4. Build idempotency key
    let idempotencyKey: string
    if (triggerType === 'scheduled_time_reached') {
      idempotencyKey = buildScheduleIdempotencyKey(businessId, rule.id, new Date())
    } else if (triggerType === 'inventory.low_stock') {
      idempotencyKey = buildInventoryIdempotencyKey(businessId, rule.id, entityId)
    } else {
      idempotencyKey = buildEventIdempotencyKey(businessId, rule.id, triggerType, entityId)
    }

    // 5. Create a queued run
    const { data: run, error: runError } = await supabase
      .from('automation_runs')
      .insert({
        business_id: businessId,
        rule_id: rule.id,
        trigger_type: triggerType,
        trigger_event_id: entityId,
        entity_type: entityType ?? null,
        entity_id: entityId,
        status: 'processing',
        action_results: [],
        attempt_count: 1,
        idempotency_key: idempotencyKey,
        execution_depth: executionDepth + 1,
        source,
        claimed_at: new Date().toISOString(),
      })
      .select('id')
      .maybeSingle()

    if (runError) {
      // Idempotency conflict (23505) = already processed → skip silently
      if ((runError as { code?: string }).code === '23505') {
        continue
      }
      result.runs.push({
        ruleId: rule.id,
        ruleName: rule.name,
        runId: '',
        status: 'skipped',
        error: `Failed to create run: ${runError.message}`,
      })
      continue
    }

    if (!run?.id) {
      continue
    }

    const runId = run.id as string
    result.runsCreated++

    // 6. Execute actions
    try {
      const actionResults = await executeActions(
        {
          supabase,
          businessId,
          ruleId: rule.id,
          runId,
          entityType,
          entityId,
          context,
          executionDepth: executionDepth + 1,
          originatedRuleIds: [...originatedRuleIds, rule.id],
          triggerType,
        },
        rule.actions,
      )

      const allSucceeded = actionResults.every((r) => r.status === 'succeeded')

      if (allSucceeded) {
        await markRunSucceeded(supabase, businessId, runId, actionResults)
        await incrementRunCount(supabase, businessId, rule.id)
        result.runsSucceeded++
        result.runs.push({
          ruleId: rule.id,
          ruleName: rule.name,
          runId,
          status: 'succeeded',
        })
      } else {
        const firstFailure = actionResults.find((r) => r.status !== 'succeeded')
        await markRunFailed(supabase, businessId, runId, actionResults, {
          code: firstFailure?.error?.code ?? 'ACTION_FAILED',
          message: firstFailure?.error?.message ?? 'One or more actions failed.',
          retryable: false,
        })
        result.runsFailed++
        result.runs.push({
          ruleId: rule.id,
          ruleName: rule.name,
          runId,
          status: 'failed',
          error: firstFailure?.error?.message,
        })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unexpected execution error'
      await markRunFailed(supabase, businessId, runId, [], {
        code: 'EXECUTION_ERROR',
        message,
        retryable: false,
      })
      result.runsFailed++
      result.runs.push({
        ruleId: rule.id,
        ruleName: rule.name,
        runId,
        status: 'failed',
        error: message,
      })
    }
  }

  return result
}
