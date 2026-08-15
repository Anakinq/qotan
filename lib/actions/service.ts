/**
 * Action engine service — the orchestration the AI service delegates to.
 *
 * Model output is never authoritative. This module:
 *   - turns a validated proposal into a persisted action_requests row
 *   - requires customer confirmation for order changes and enforces its TTL
 *   - executes ONLY stored, re-validated parameters through the Phase 2 RPCs
 *   - guarantees idempotency (same identity never executes twice)
 *   - emits deterministic replies + audit events for every transition
 */

import { writeAuditLog, type AuditLogEntry } from '@/lib/audit'

import { isConfirmation, isDecline } from './confirmation'
import { ActionError } from './errors'
import { actionExecutors } from './executor'
import { buildIdempotencyKey, hashParameters } from './idempotency'
import {
  claimProposal,
  findActionRequestByKey,
  findActiveProposal,
  insertActionRequest,
  setActionRequestStatus,
} from './store'
import {
  approvalReply,
  buildConfirmationPrompt,
  duplicateReply,
  expiredReply,
  failureReply,
  invalidProposalReply,
  rejectedReply,
} from './summary'
import { assertActionAuthorized } from './authorization'
import { parseActionProposal } from './validation'
import type {
  ActionContext,
  ActionName,
  ActionProposal,
  ActionRequestRowLike,
  ActionTurnResult,
  CancelOrderParameters,
  CreateOrderParameters,
  UpdateOrderParameters,
} from './types'

export const DEFAULT_CONFIRMATION_TTL_MS = 15 * 60 * 1000

function nowFn(ctx: ActionContext): Date {
  return (ctx.now ?? (() => new Date()))()
}

function ttlMs(ctx: ActionContext): number {
  return ctx.confirmationTtlMs ?? DEFAULT_CONFIRMATION_TTL_MS
}

function audit(ctx: ActionContext, entry: Omit<AuditLogEntry, 'userId' | 'businessId'>): void {
  const write = ctx.audit ?? writeAuditLog
  void write({
    ...entry,
    userId: ctx.userId ?? null,
    businessId: ctx.businessId,
  })
}

function turn(name: ActionName, status: ActionTurnResult['status'], message: string, extra: Partial<ActionTurnResult> = {}): ActionTurnResult {
  return { name, status, message, ...extra }
}

/**
 * Handle a user message that confirms or declines the pending proposal.
 * Returns null when the message is ordinary chat (caller runs the provider).
 */
export async function handlePendingTurn(ctx: ActionContext, message: string): Promise<ActionTurnResult | null> {
  const pending = await findActiveProposal(ctx.supabase, { businessId: ctx.businessId, conversationId: ctx.conversationId })
  if (!pending) return null
  if (isDecline(message)) return rejectAction(ctx, pending)
  if (isConfirmation(message)) return confirmAction(ctx, pending)
  return null
}

export async function rejectAction(ctx: ActionContext, pending: ActionRequestRowLike): Promise<ActionTurnResult> {
  await setActionRequestStatus(ctx.supabase, { businessId: ctx.businessId, id: pending.id, status: 'rejected', reason: 'declined' })
  audit(ctx, { action: `action.${pending.action}.rejected`, tableName: 'action_requests', recordId: pending.id })
  return turn(pending.action, 'rejected', rejectedReply())
}

export async function confirmAction(ctx: ActionContext, pending: ActionRequestRowLike): Promise<ActionTurnResult> {
  const now = nowFn(ctx)
  if (pending.expires_at && new Date(pending.expires_at).getTime() < now.getTime()) {
    await setActionRequestStatus(ctx.supabase, { businessId: ctx.businessId, id: pending.id, status: 'expired', reason: 'ttl' })
    audit(ctx, { action: `action.${pending.action}.expired`, tableName: 'action_requests', recordId: pending.id })
    return turn(pending.action, 'expired', expiredReply())
  }

  const claimed = await claimProposal(ctx.supabase, { businessId: ctx.businessId, id: pending.id })
  if (!claimed) {
    audit(ctx, { action: `action.${pending.action}.in_progress`, tableName: 'action_requests', recordId: pending.id })
    return turn(pending.action, 'confirmed', duplicateReply())
  }

  return executeAction(ctx, claimed)
}

export async function executeAction(ctx: ActionContext, row: ActionRequestRowLike): Promise<ActionTurnResult> {
  const executor = actionExecutors[row.action]
  const executedAt = nowFn(ctx)

  try {
    const outcome = await executor(ctx, row)
    await setActionRequestStatus(ctx.supabase, {
      businessId: ctx.businessId,
      id: row.id,
      status: 'executed',
      result: outcome.result,
      executedAt,
    })
    audit(ctx, {
      action: `action.${row.action}.executed`,
      tableName: 'orders',
      recordId: outcome.auditRecordId ?? row.id,
      newData: outcome.result,
    })
    const orderNumber = 'orderNumber' in outcome.result ? String(outcome.result.orderNumber) : undefined
    return turn(row.action, 'executed', approvalReply(row.action, outcome), {
      summary: orderNumber,
      result: outcome.result,
    })
  } catch (error) {
    const actionError = error instanceof ActionError ? error : new ActionError('INTERNAL', 'Unexpected failure.')
    const failure = { code: actionError.code, message: actionError.message }
    try {
      await setActionRequestStatus(ctx.supabase, { businessId: ctx.businessId, id: row.id, status: 'failed', error: failure, executedAt })
    } catch {
      // the failure is recorded in audit + the reply even if the bookkeeping update fails
    }
    audit(ctx, { action: `action.${row.action}.failed`, tableName: 'action_requests', recordId: row.id, newData: failure })
    return turn(row.action, 'failed', failureReply(row.action, actionError))
  }
}

export async function proposeAction(
  ctx: ActionContext,
  proposal: ActionProposal,
): Promise<ActionTurnResult> {
  assertActionAuthorized(proposal.action, { businessId: ctx.businessId, customerId: ctx.customerId })

  const parameters = proposal.parameters
  const parametersHash = hashParameters(parameters)
  const idempotencyKey = buildIdempotencyKey({
    businessId: ctx.businessId,
    conversationId: ctx.conversationId,
    action: proposal.action,
    parameters,
  })

  const existing = await findActionRequestByKey(ctx.supabase, {
    businessId: ctx.businessId,
    conversationId: ctx.conversationId,
    action: proposal.action,
    idempotencyKey,
  })

  if (existing) {
    if (existing.status === 'proposed' || existing.status === 'confirmed') {
      return turn(existing.action, existing.status, duplicateReply())
    }
    if (existing.status === 'executed') {
      const message = approvalReply(existing.action, { result: existing.result ?? {} })
      return turn(existing.action, 'executed', message, { result: existing.result ?? undefined })
    }
    // failed / rejected / expired rows may be re-proposed (partial unique index allows it)
  }

  const active = await findActiveProposal(ctx.supabase, { businessId: ctx.businessId, conversationId: ctx.conversationId })
  if (active && active.id !== existing?.id) {
    await setActionRequestStatus(ctx.supabase, { businessId: ctx.businessId, id: active.id, status: 'expired', reason: 'superseded' })
    audit(ctx, { action: `action.${active.action}.expired`, tableName: 'action_requests', recordId: active.id, newData: { reason: 'superseded' } })
  }

  const row = await insertActionRequest(ctx.supabase, {
    businessId: ctx.businessId,
    conversationId: ctx.conversationId,
    customerId: ctx.customerId,
    action: proposal.action,
    idempotencyKey,
    parameters: parameters as unknown as Record<string, unknown>,
    parametersHash,
    expiresAt: new Date(nowFn(ctx).getTime() + ttlMs(ctx)),
  })
  audit(ctx, { action: `action.${proposal.action}.proposed`, tableName: 'action_requests', recordId: row.id })

  if (proposal.action === 'UPDATE_ORDER') {
    const claimed = await claimProposal(ctx.supabase, { businessId: ctx.businessId, id: row.id })
    if (!claimed) return turn(proposal.action, 'confirmed', duplicateReply())
    return executeAction(ctx, claimed)
  }

  try {
    const prompt = await buildConfirmationPrompt(ctx, proposal.action, parameters)
    return turn(proposal.action, 'proposed', prompt)
  } catch (error) {
    const actionError = error instanceof ActionError ? error : new ActionError('INTERNAL', 'Unexpected failure.')
    const failure = { code: actionError.code, message: actionError.message }
    await setActionRequestStatus(ctx.supabase, { businessId: ctx.businessId, id: row.id, status: 'failed', error: failure })
    audit(ctx, { action: `action.${proposal.action}.failed`, tableName: 'action_requests', recordId: row.id, newData: failure })
    return turn(proposal.action, 'failed', failureReply(proposal.action, actionError))
  }
}

export function invalidActionTurn(kind: 'UNKNOWN_ACTION' | 'INVALID_PARAMETERS'): ActionTurnResult {
  return turn('CREATE_ORDER', 'failed', invalidProposalReply(kind))
}

/** Compact, customer-safe description of a pending proposal (for the system prompt). */
export function pendingActionNote(row: ActionRequestRowLike): string {
  switch (row.action) {
    case 'CREATE_ORDER': {
      const params = row.parameters as unknown as CreateOrderParameters
      return `a new order (${params.items.length} item${params.items.length === 1 ? '' : 's'})`
    }
    case 'CANCEL_ORDER': {
      const params = row.parameters as unknown as CancelOrderParameters
      return `cancelling order ${params.order_number}`
    }
    case 'UPDATE_ORDER': {
      const params = row.parameters as unknown as UpdateOrderParameters
      return `adding a note to order ${params.order_number}`
    }
    default:
      return 'an action'
  }
}

export async function parseAndPropose(ctx: ActionContext, modelText: string): Promise<ActionTurnResult | null> {
  const parsed = parseActionProposal(modelText)
  if (!parsed) return null
  if ('invalid' in parsed) return invalidActionTurn(parsed.invalid)
  try {
    return await proposeAction(ctx, parsed.proposal)
  } catch (error) {
    if (!(error instanceof ActionError)) throw error
    return turn(parsed.proposal.action, 'failed', failureReply(parsed.proposal.action, error))
  }
}
