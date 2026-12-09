/**
 * Phase 9 — Automation run queue processor.
 *
 * Handles retry and bulk processing of automation_runs that are:
 *   - 'queued' (normal enqueue path)
 *   - 'failed' (retryable failures within attempt budget)
 *   - stale 'processing' (stuck claims)
 *
 * Uses CAS claim pattern identical to channel outbound queue.
 * Called by the cron endpoint (Phase 9C) on each sweep tick.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import {
  AUTOMATION_CLAIM_TTL_MS,
  AUTOMATION_RETRY_BACKOFF_MS,
  AUTOMATION_MAX_ATTEMPTS,
} from './constants'
import type { AutomationRun } from './types'
import { executeActions } from './actions'
import { markRunSucceeded, markRunFailed } from './store'
import { isBusinessAvailable } from '@/lib/auth/tenant'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface QueueSweepResult {
  processed: number
  succeeded: number
  failed: number
  stale: number
}

// ---------------------------------------------------------------------------
// Queue sweep
// ---------------------------------------------------------------------------

export async function sweepAutomationQueue(
  supabase: SupabaseClient,
  limit: number = 10,
): Promise<QueueSweepResult> {
  const now = new Date()
  const result: QueueSweepResult = { processed: 0, succeeded: 0, failed: 0, stale: 0 }

  const candidates = await fetchClaimableRuns(supabase, now, limit)
  if (candidates.length === 0) return result

  for (const candidate of candidates) {
    const claimed = await claimRun(supabase, candidate, now)
    if (!claimed) continue

    result.processed++
    await processClaimedRun(supabase, claimed, result)
  }

  return result
}

// ---------------------------------------------------------------------------
// Candidate fetching
// ---------------------------------------------------------------------------

interface ClaimableCandidate {
  id: string
  business_id: string
  rule_id: string
  trigger_type: string
  trigger_event_id: string
  entity_type: string | null
  entity_id: string | null
  status: string
  attempt_count: number
  claimed_at: string | null
  execution_depth: number
  source: string
}

async function fetchClaimableRuns(
  supabase: SupabaseClient,
  now: Date,
  limit: number,
): Promise<ClaimableCandidate[]> {
  const staleCutoff = new Date(now.getTime() - AUTOMATION_CLAIM_TTL_MS).toISOString()
  const retryCutoff = new Date(now.getTime() - AUTOMATION_RETRY_BACKOFF_MS[0]).toISOString()

  // Try queued runs first
  const { data: queued, error: queuedError } = await supabase
    .from('automation_runs')
    .select('id, business_id, rule_id, trigger_type, trigger_event_id, entity_type, entity_id, status, attempt_count, claimed_at, execution_depth, source')
    .eq('status', 'queued')
    .order('created_at', { ascending: true })
    .limit(limit)

  if (!queuedError && queued && queued.length > 0) {
    return queued as ClaimableCandidate[]
  }

  // Then stale processing runs
  const { data: stale, error: staleError } = await supabase
    .from('automation_runs')
    .select('id, business_id, rule_id, trigger_type, trigger_event_id, entity_type, entity_id, status, attempt_count, claimed_at, execution_depth, source')
    .eq('status', 'processing')
    .lt('claimed_at', staleCutoff)
    .order('claimed_at', { ascending: true })
    .limit(limit)

  if (!staleError && stale && stale.length > 0) {
    return stale as ClaimableCandidate[]
  }

  // Then retryable failed runs
  const { data: failed, error: failedError } = await supabase
    .from('automation_runs')
    .select('id, business_id, rule_id, trigger_type, trigger_event_id, entity_type, entity_id, status, attempt_count, claimed_at, execution_depth, source')
    .eq('status', 'failed')
    .lt('attempt_count', AUTOMATION_MAX_ATTEMPTS)
    .lt('claimed_at', retryCutoff)
    .order('claimed_at', { ascending: true })
    .limit(limit)

  if (!failedError && failed && failed.length > 0) {
    return failed as ClaimableCandidate[]
  }

  return []
}

// ---------------------------------------------------------------------------
// CAS claim
// ---------------------------------------------------------------------------

async function claimRun(
  supabase: SupabaseClient,
  candidate: ClaimableCandidate,
  now: Date,
): Promise<AutomationRun | null> {
  if (!(await isBusinessAvailable(supabase, candidate.business_id))) return null

  const staleCutoff = new Date(now.getTime() - AUTOMATION_CLAIM_TTL_MS).toISOString()
  const retryCutoff = new Date(now.getTime() - AUTOMATION_RETRY_BACKOFF_MS[0]).toISOString()

  let query = supabase
    .from('automation_runs')
    .update({
      status: 'processing',
      claimed_at: now.toISOString(),
      attempt_count: candidate.attempt_count + 1,
    })
    .eq('id', candidate.id)
    .eq('business_id', candidate.business_id)

  if (candidate.status === 'queued') {
    query = query.eq('status', 'queued')
  } else if (candidate.status === 'processing') {
    query = query.eq('status', 'processing').lt('claimed_at', staleCutoff)
  } else if (candidate.status === 'failed') {
    query = query.eq('status', 'failed').lt('attempt_count', AUTOMATION_MAX_ATTEMPTS).lt('claimed_at', retryCutoff)
  } else {
    return null
  }

  const { data, error } = await query.select('*').maybeSingle()
  if (error || !data) return null

  return {
    id: data.id,
    business_id: data.business_id,
    rule_id: data.rule_id,
    trigger_type: data.trigger_type,
    trigger_event_id: data.trigger_event_id,
    entity_type: data.entity_type ?? null,
    entity_id: data.entity_id ?? null,
    status: data.status,
    action_results: data.action_results ?? [],
    attempt_count: data.attempt_count ?? 0,
    claimed_at: data.claimed_at ?? null,
    failed_at: data.failed_at ?? null,
    succeeded_at: data.succeeded_at ?? null,
    last_error: data.last_error ?? null,
    idempotency_key: data.idempotency_key,
    execution_depth: data.execution_depth ?? 0,
    source: data.source ?? 'event',
    created_at: data.created_at,
    updated_at: data.updated_at,
  } as AutomationRun
}

// ---------------------------------------------------------------------------
// Process a single claimed run
// ---------------------------------------------------------------------------

async function processClaimedRun(
  supabase: SupabaseClient,
  run: AutomationRun,
  result: QueueSweepResult,
): Promise<void> {
  const { data: rule, error: ruleError } = await supabase
    .from('automation_rules')
    .select('id, name, actions')
    .eq('business_id', run.business_id)
    .eq('id', run.rule_id)
    .maybeSingle()

  if (ruleError || !rule) {
    await markRunFailed(supabase, run.business_id, run.id, [], {
      code: 'RULE_NOT_FOUND',
      message: 'Automation rule not found for this run.',
      retryable: false,
    })
    result.failed++
    return
  }

  const actions = (rule as { actions: Array<{ type: string; params: Record<string, unknown> }> }).actions as any

  try {
    const actionResults = await executeActions(
      {
        supabase,
        businessId: run.business_id,
        ruleId: run.rule_id,
        runId: run.id,
        entityType: run.entity_type,
        entityId: run.entity_id,
        context: {},
        executionDepth: run.execution_depth,
        originatedRuleIds: [],
        triggerType: run.trigger_type as any,
      },
      actions,
    )

    const allSucceeded = actionResults.every((r) => r.status === 'succeeded')

    if (allSucceeded) {
      await markRunSucceeded(supabase, run.business_id, run.id, actionResults)
      result.succeeded++
    } else {
      const firstFailure = actionResults.find((r) => r.status !== 'succeeded')
      await markRunFailed(supabase, run.business_id, run.id, actionResults, {
        code: firstFailure?.error?.code ?? 'ACTION_FAILED',
        message: firstFailure?.error?.message ?? 'One or more actions failed.',
        retryable: true,
      })
      result.failed++
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected processing error'
    await markRunFailed(supabase, run.business_id, run.id, [], {
      code: 'PROCESSING_ERROR',
      message,
      retryable: true,
    })
    result.failed++
  }
}
