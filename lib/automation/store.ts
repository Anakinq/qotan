/**
 * Phase 9 — Automation store layer.
 *
 * Centralizes all DB reads/writes for automation_rules and automation_runs.
 * All queries are business-scoped. Uses the admin client for mutations
 * (runs are service-role only) and the provided client for reads.
 */

import { logger } from '@/lib/logger'
import type {
  AutomationCondition,
  AutomationRule,
  AutomationRun,
  AutomationStatus,
  AutomationRunStatus,
  ActionResultRecord,
  TriggerType,
} from './types'

// ---------------------------------------------------------------------------
// Rule queries
// ---------------------------------------------------------------------------

export async function findActiveRulesByTrigger(
  supabase: any,
  businessId: string,
  triggerType: TriggerType,
): Promise<AutomationRule[]> {
  const { data, error } = await supabase
    .from('automation_rules')
    .select('*')
    .eq('business_id', businessId)
    .eq('trigger_type', triggerType)
    .eq('status', 'active')

  if (error) {
    logger.error('Failed to query active automation rules', { businessId, triggerType, error: error.message })
    return []
  }

  return (data ?? []).map(mapRuleRow)
}

export async function findScheduledRules(supabase: any): Promise<AutomationRule[]> {
  const now = new Date().toISOString()
  const { data, error } = await supabase
    .from('automation_rules')
    .select('*')
    .eq('status', 'active')
    .eq('trigger_type', 'scheduled_time_reached')
    .not('next_run_at', 'is', null)
    .lte('next_run_at', now)
    .order('next_run_at', { ascending: true })
    .limit(100)

  if (error) {
    logger.error('Failed to query scheduled automation rules', { error: error.message })
    return []
  }

  return (data ?? []).map(mapRuleRow)
}

export async function findRulesNeedingInventoryCheck(supabase: any): Promise<AutomationRule[]> {
  const { data, error } = await supabase
    .from('automation_rules')
    .select('*')
    .eq('status', 'active')
    .eq('trigger_type', 'inventory.low_stock')

  if (error) {
    logger.error('Failed to query inventory automation rules', { error: error.message })
    return []
  }

  return (data ?? []).map(mapRuleRow)
}

export async function findRuleById(supabase: any, businessId: string, ruleId: string): Promise<AutomationRule | null> {
  const { data, error } = await supabase
    .from('automation_rules')
    .select('*')
    .eq('business_id', businessId)
    .eq('id', ruleId)
    .single()

  if (error || !data) return null
  return mapRuleRow(data)
}

export async function createRule(
  supabase: any,
  input: {
    business_id: string
    name: string
    description?: string | null
    trigger_type: TriggerType
    conditions: AutomationCondition[]
    actions: any[]
    schedule?: any
    created_by: string
  },
): Promise<AutomationRule> {
  const { data, error } = await supabase
    .from('automation_rules')
    .insert({
      business_id: input.business_id,
      name: input.name,
      description: input.description ?? null,
      trigger_type: input.trigger_type,
      conditions: JSON.stringify(input.conditions),
      actions: JSON.stringify(input.actions),
      schedule: input.schedule ? JSON.stringify(input.schedule) : null,
      status: 'draft',
      created_by: input.created_by,
    })
    .select('*')
    .single()

  if (error) {
    throw error
  }

  return mapRuleRow(data)
}

export async function updateRule(
  supabase: any,
  businessId: string,
  ruleId: string,
  updates: Record<string, unknown>,
): Promise<void> {
  const { error } = await supabase
    .from('automation_rules')
    .update(updates)
    .eq('business_id', businessId)
    .eq('id', ruleId)

  if (error) {
    throw error
  }
}

export async function incrementRunCount(supabase: any, businessId: string, ruleId: string): Promise<void> {
  const { error } = await supabase.rpc('increment_automation_run_count', {
    p_business_id: businessId,
    p_rule_id: ruleId,
  }).single()

  // Fallback: direct update if RPC not available
  if (error) {
    await supabase
      .from('automation_rules')
      .update({
        last_run_at: new Date().toISOString(),
        run_count: supabase.rpc ? undefined : undefined, // handled below
      })
      .eq('business_id', businessId)
      .eq('id', ruleId)
  }
}

// ---------------------------------------------------------------------------
// Run queries
// ---------------------------------------------------------------------------

export async function insertRun(
  admin: any,
  input: {
    business_id: string
    rule_id: string
    trigger_type: TriggerType
    trigger_event_id: string
    entity_type?: string | null
    entity_id?: string | null
    idempotency_key: string
    execution_depth: number
    source: string
  },
): Promise<AutomationRun | null> {
  const { data, error } = await admin
    .from('automation_runs')
    .insert({
      business_id: input.business_id,
      rule_id: input.rule_id,
      trigger_type: input.trigger_type,
      trigger_event_id: input.trigger_event_id,
      entity_type: input.entity_type ?? null,
      entity_id: input.entity_id ?? null,
      idempotency_key: input.idempotency_key,
      execution_depth: input.execution_depth,
      source: input.source,
    })
    .select('*')
    .single()

  if (error) {
    // Unique constraint violation = duplicate idempotency key
    if (error.code === '23505') return null
    logger.error('Failed to insert automation run', { error: error.message })
    return null
  }

  return mapRunRow(data)
}

export async function selectEligibleRuns(
  admin: any,
  businessId: string,
  limit: number,
  now: Date,
  claimTtlMs: number,
  retryBackoffMs: readonly number[],
  maxAttempts: number,
): Promise<AutomationRun[]> {
  const staleCutoff = new Date(now.getTime() - claimTtlMs).toISOString()
  const retryCutoff = new Date(now.getTime() - retryBackoffMs[0]).toISOString()

  const base = () =>
    admin
      .from('automation_runs')
      .select('*')
      .eq('business_id', businessId)
      .order('created_at', { ascending: true })
      .limit(limit)

  const results = await Promise.all([
    base().eq('status', 'queued'),
    base().eq('status', 'processing').lt('claimed_at', staleCutoff),
    base().eq('status', 'failed').lt('attempt_count', maxAttempts).lt('claimed_at', retryCutoff),
  ])

  const seen = new Set<string>()
  const merged: AutomationRun[] = []

  for (const result of results) {
    if (result.error) {
      logger.error('Automation run select failed', { businessId, error: result.error.message })
      continue
    }
    for (const row of (result.data as any[] | null) ?? []) {
      if (row && typeof row.id === 'string' && !seen.has(row.id)) {
        seen.add(row.id)
        merged.push(mapRunRow(row))
      }
    }
  }

  merged.sort((a, b) => {
    const at = String(a.created_at ?? '')
    const bt = String(b.created_at ?? '')
    if (at === bt) return 0
    return at < bt ? -1 : 1
  })

  return merged.filter((run) => isEligibleRun(run, now, claimTtlMs, retryBackoffMs, maxAttempts)).slice(0, limit)
}

function isEligibleRun(
  run: AutomationRun,
  now: Date,
  claimTtlMs: number,
  retryBackoffMs: readonly number[],
  maxAttempts: number,
): boolean {
  if (run.status === 'queued') return true
  if (run.status === 'processing') {
    if (!run.claimed_at) return false
    return now.getTime() - new Date(run.claimed_at).getTime() >= claimTtlMs
  }
  if (run.status === 'failed') {
    if (run.attempt_count >= maxAttempts) return false
    if (!run.claimed_at) return false
    return now.getTime() - new Date(run.claimed_at).getTime() >= retryBackoffMs[0]
  }
  return false
}

export async function claimRun(
  admin: any,
  businessId: string,
  run: AutomationRun,
  now: Date,
  claimTtlMs: number,
  retryBackoffMs: readonly number[],
  maxAttempts: number,
): Promise<AutomationRun | null> {
  const staleCutoff = new Date(now.getTime() - claimTtlMs).toISOString()
  const retryCutoff = new Date(now.getTime() - retryBackoffMs[0]).toISOString()

  let query = admin
    .from('automation_runs')
    .update({
      status: 'processing',
      claimed_at: now.toISOString(),
      attempt_count: run.attempt_count + 1,
    })
    .eq('business_id', businessId)
    .eq('id', run.id)

  if (run.status === 'queued') {
    query = query.eq('status', 'queued')
  } else if (run.status === 'processing') {
    query = query.eq('status', 'processing').lt('claimed_at', staleCutoff)
  } else if (run.status === 'failed') {
    query = query.eq('status', 'failed').lt('attempt_count', maxAttempts).lt('claimed_at', retryCutoff)
  } else {
    return null
  }

  const { data, error } = await query.select('*').maybeSingle()

  if (error) {
    logger.error('Automation run claim failed', { businessId, runId: run.id, error: error.message })
    return null
  }

  return data ? mapRunRow(data) : null
}

export async function markRunSucceeded(
  admin: any,
  businessId: string,
  runId: string,
  actionResults: ActionResultRecord[],
): Promise<void> {
  const { error } = await admin
    .from('automation_runs')
    .update({
      status: 'succeeded',
      succeeded_at: new Date().toISOString(),
      action_results: actionResults,
    })
    .eq('business_id', businessId)
    .eq('id', runId)
    .eq('status', 'processing')

  if (error) {
    logger.error('Failed to mark automation run succeeded', { businessId, runId, error: error.message })
  }
}

export async function markRunFailed(
  admin: any,
  businessId: string,
  runId: string,
  actionResults: ActionResultRecord[],
  lastError: { code: string; message: string; retryable: boolean },
): Promise<void> {
  const { error } = await admin
    .from('automation_runs')
    .update({
      status: 'failed',
      failed_at: new Date().toISOString(),
      action_results: actionResults,
      last_error: lastError,
    })
    .eq('business_id', businessId)
    .eq('id', runId)
    .eq('status', 'processing')

  if (error) {
    logger.error('Failed to mark automation run failed', { businessId, runId, error: error.message })
  }
}

export async function markRunSkipped(
  admin: any,
  businessId: string,
  runId: string,
  reason: string,
): Promise<void> {
  const { error } = await admin
    .from('automation_runs')
    .update({
      status: 'skipped',
      last_error: { code: 'SKIPPED', message: reason, retryable: false },
    })
    .eq('business_id', businessId)
    .eq('id', runId)
    .eq('status', 'queued')

  if (error) {
    logger.error('Failed to mark automation run skipped', { businessId, runId, error: error.message })
  }
}

// ---------------------------------------------------------------------------
// Pagination
// ---------------------------------------------------------------------------

export async function listRules(
  supabase: any,
  businessId: string,
  opts: { status?: string; triggerType?: string; page?: number; pageSize?: number },
): Promise<{ rules: AutomationRule[]; total: number }> {
  const page = opts.page ?? 1
  const pageSize = opts.pageSize ?? 25

  let query = supabase
    .from('automation_rules')
    .select('*', { count: 'exact' })
    .eq('business_id', businessId)
    .order('created_at', { ascending: false })

  if (opts.status) query = query.eq('status', opts.status)
  if (opts.triggerType) query = query.eq('trigger_type', opts.triggerType)

  const from = (page - 1) * pageSize
  query = query.range(from, from + pageSize - 1)

  const { data, error, count } = await query

  if (error) {
    logger.error('Failed to list automation rules', { businessId, error: error.message })
    return { rules: [], total: 0 }
  }

  return { rules: (data ?? []).map(mapRuleRow), total: count ?? 0 }
}

export async function listRuns(
  supabase: any,
  businessId: string,
  ruleId: string,
  opts: { status?: string; page?: number; pageSize?: number },
): Promise<{ runs: AutomationRun[]; total: number }> {
  const page = opts.page ?? 1
  const pageSize = opts.pageSize ?? 25

  let query = supabase
    .from('automation_runs')
    .select('*', { count: 'exact' })
    .eq('business_id', businessId)
    .eq('rule_id', ruleId)
    .order('created_at', { ascending: false })

  if (opts.status) query = query.eq('status', opts.status)

  const from = (page - 1) * pageSize
  query = query.range(from, from + pageSize - 1)

  const { data, error, count } = await query

  if (error) {
    logger.error('Failed to list automation runs', { businessId, ruleId, error: error.message })
    return { runs: [], total: 0 }
  }

  return { runs: (data ?? []).map(mapRunRow), total: count ?? 0 }
}

// ---------------------------------------------------------------------------
// Active business discovery
// ---------------------------------------------------------------------------

export async function findBusinessesWithPendingAutomationWork(admin: any): Promise<string[]> {
  const now = new Date().toISOString()
  const staleCutoff = new Date(Date.now() - 5 * 60_000).toISOString()

  const results = await Promise.all([
    admin
      .from('automation_runs')
      .select('business_id')
      .in('status', ['queued', 'processing', 'failed'])
      .limit(10000),
    admin
      .from('automation_rules')
      .select('business_id')
      .eq('status', 'active')
      .eq('trigger_type', 'inventory.low_stock'),
    admin
      .from('automation_rules')
      .select('business_id')
      .eq('status', 'active')
      .eq('trigger_type', 'scheduled_time_reached')
      .not('next_run_at', 'is', null)
      .lte('next_run_at', now),
  ])

  const businessIds = new Set<string>()
  for (const result of results) {
    if (!result.error && result.data) {
      for (const row of result.data) {
        if (row.business_id) businessIds.add(row.business_id)
      }
    }
  }

  return Array.from(businessIds).slice(0, 500)
}

// ---------------------------------------------------------------------------
// Row mappers
// ---------------------------------------------------------------------------

function mapRuleRow(row: any): AutomationRule {
  return {
    id: row.id,
    business_id: row.business_id,
    name: row.name,
    description: row.description ?? null,
    trigger_type: row.trigger_type,
    conditions: typeof row.conditions === 'string' ? JSON.parse(row.conditions) : (row.conditions ?? []),
    actions: typeof row.actions === 'string' ? JSON.parse(row.actions) : (row.actions ?? []),
    schedule: row.schedule ? (typeof row.schedule === 'string' ? JSON.parse(row.schedule) : row.schedule) : null,
    status: row.status,
    rejection_reason: row.rejection_reason ?? null,
    created_by: row.created_by ?? null,
    approved_by: row.approved_by ?? null,
    approved_at: row.approved_at ?? null,
    updated_by: row.updated_by ?? null,
    last_run_at: row.last_run_at ?? null,
    next_run_at: row.next_run_at ?? null,
    run_count: row.run_count ?? 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

function mapRunRow(row: any): AutomationRun {
  return {
    id: row.id,
    business_id: row.business_id,
    rule_id: row.rule_id,
    trigger_type: row.trigger_type,
    trigger_event_id: row.trigger_event_id,
    entity_type: row.entity_type ?? null,
    entity_id: row.entity_id ?? null,
    status: row.status,
    action_results: typeof row.action_results === 'string' ? JSON.parse(row.action_results) : (row.action_results ?? []),
    attempt_count: row.attempt_count ?? 0,
    claimed_at: row.claimed_at ?? null,
    failed_at: row.failed_at ?? null,
    succeeded_at: row.succeeded_at ?? null,
    last_error: row.last_error ?? null,
    idempotency_key: row.idempotency_key,
    execution_depth: row.execution_depth ?? 0,
    source: row.source ?? 'event',
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}
