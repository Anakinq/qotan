/**
 * Persistence for action_requests (Phase 4.3 migration 008).
 *
 * All reads/writes go through the member-session client so RLS (is_business_member)
 * and the database are the ultimate authority. The engine writes the exact
 * parameters hash + idempotency key so confirmation and replay are grounded in
 * what was actually approved, never in what the model just emitted.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import type { ActionName, ActionRequestRowLike, ActionStatus } from './types'
import { ActionError } from './errors'

function mapRow(row: unknown): ActionRequestRowLike {
  return row as ActionRequestRowLike
}

export async function insertActionRequest(
  supabase: SupabaseClient,
  input: {
    businessId: string
    conversationId: string
    customerId: string | null
    action: ActionName
    idempotencyKey: string
    parameters: Record<string, unknown>
    parametersHash: string
    expiresAt: Date
  },
): Promise<ActionRequestRowLike> {
  const { data, error } = await supabase
    .from('action_requests')
    .insert({
      business_id: input.businessId,
      conversation_id: input.conversationId,
      customer_id: input.customerId,
      action: input.action,
      idempotency_key: input.idempotencyKey,
      parameters: input.parameters,
      parameters_hash: input.parametersHash,
      status: 'proposed',
      expires_at: input.expiresAt.toISOString(),
    })
    .select('*')
    .single()

  if (error || !data) {
    throw new ActionError('INTERNAL', 'Unable to record the action request.', { detail: error?.message })
  }
  return mapRow(data)
}

/** Latest row for an identity (active or terminal), newest first. */
export async function findActionRequestByKey(
  supabase: SupabaseClient,
  input: { businessId: string; conversationId: string; action: ActionName; idempotencyKey: string },
): Promise<ActionRequestRowLike | null> {
  const { data, error } = await supabase
    .from('action_requests')
    .select('*')
    .eq('business_id', input.businessId)
    .eq('conversation_id', input.conversationId)
    .eq('action', input.action)
    .eq('idempotency_key', input.idempotencyKey)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    throw new ActionError('INTERNAL', 'Unable to read the action request.', { detail: error.message })
  }
  return data ? mapRow(data) : null
}

/** The single active pending proposal for a conversation (proposed or confirmed). */
export async function findActiveProposal(
  supabase: SupabaseClient,
  input: { businessId: string; conversationId: string },
): Promise<ActionRequestRowLike | null> {
  const { data, error } = await supabase
    .from('action_requests')
    .select('*')
    .eq('business_id', input.businessId)
    .eq('conversation_id', input.conversationId)
    .in('status', ['proposed', 'confirmed'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    throw new ActionError('INTERNAL', 'Unable to read the pending action.', { detail: error.message })
  }
  return data ? mapRow(data) : null
}

export async function findActionRequestById(
  supabase: SupabaseClient,
  input: { businessId: string; id: string },
): Promise<ActionRequestRowLike | null> {
  const { data, error } = await supabase
    .from('action_requests')
    .select('*')
    .eq('business_id', input.businessId)
    .eq('id', input.id)
    .maybeSingle()

  if (error) {
    throw new ActionError('INTERNAL', 'Unable to read the action request.', { detail: error.message })
  }
  return data ? mapRow(data) : null
}

/**
 * Atomic claim: propose -> confirmed. Only the first caller wins; a second
 * concurrent caller receives null (duplicate / in-flight) and must not execute.
 */
export async function claimProposal(
  supabase: SupabaseClient,
  input: { businessId: string; id: string },
): Promise<ActionRequestRowLike | null> {
  const { data, error } = await supabase
    .from('action_requests')
    .update({ status: 'confirmed' })
    .eq('business_id', input.businessId)
    .eq('id', input.id)
    .eq('status', 'proposed')
    .select('*')
    .single()

  if (error) {
    throw new ActionError('INTERNAL', 'Unable to confirm the action.', { detail: error.message })
  }
  return data ? mapRow(data) : null
}

export interface SetStatusInput {
  status: ActionStatus
  result?: Record<string, unknown> | null
  error?: { code: string; message: string } | null
  reason?: string
  executedAt?: Date | null
}

export async function setActionRequestStatus(
  supabase: SupabaseClient,
  input: { businessId: string; id: string } & SetStatusInput,
): Promise<ActionRequestRowLike | null> {
  const patch: Record<string, unknown> = { status: input.status }
  if ('result' in input) patch.result = input.result ?? null
  if ('error' in input) patch.error = input.error ?? null
  if (input.reason) patch.error = { ...((patch.error as Record<string, unknown>) ?? {}), reason: input.reason }
  if (input.executedAt) patch.executed_at = input.executedAt.toISOString()

  const { data, error } = await supabase
    .from('action_requests')
    .update(patch)
    .eq('business_id', input.businessId)
    .eq('id', input.id)
    .select('*')
    .single()

  if (error) {
    throw new ActionError('INTERNAL', 'Unable to update the action request.', { detail: error.message })
  }
  return data ? mapRow(data) : null
}
