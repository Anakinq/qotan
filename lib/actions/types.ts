/**
 * Phase 4.3 — controlled action-engine types.
 *
 * The AI proposes; the application decides. These types describe the trusted
 * boundary: the model may only emit an `ActionProposal` (action + parameters),
 * and the engine re-derives every authoritative value (price, stock, ownership,
 * tenant) from the database before anything executes.
 */

import type { AuditLogEntry } from '@/lib/audit'
import type { SupabaseClient } from '@supabase/supabase-js'

export const ACTION_NAMES = ['CREATE_ORDER', 'CANCEL_ORDER', 'UPDATE_ORDER'] as const
export type ActionName = (typeof ACTION_NAMES)[number]

export type ActionStatus = 'proposed' | 'confirmed' | 'executed' | 'failed' | 'rejected' | 'expired'
export type ConfirmationLevel = 'none' | 'required'

export interface CreateOrderParameterItem {
  /** Business SKU from the retrieved product data — resolved to a product server-side. */
  sku: string
  quantity: number
}

export interface CreateOrderParameters {
  items: CreateOrderParameterItem[]
  notes?: string
}

export interface CancelOrderParameters {
  order_number: string
}

export interface UpdateOrderParameters {
  order_number: string
  notes: string
}

export type ActionParameters = CreateOrderParameters | CancelOrderParameters | UpdateOrderParameters

export interface ActionProposal {
  action: ActionName
  parameters: ActionParameters
}

export type ActionResult = Record<string, unknown>

/** Outcome of an executor: the sanitized result plus the record id for audit. */
export interface ActionExecuteOutcome {
  result: ActionResult
  auditRecordId?: string | null
}

export type ActionExecutorFn = (ctx: ActionContext, row: ActionRequestRowLike) => Promise<ActionExecuteOutcome>

/** Safe, UI-surfaced action summary attached to an assistant message. */
export interface ActionTurnResult {
  name: ActionName
  status: ActionStatus
  message: string
  summary?: string
  result?: ActionResult
}

/** The persisted action_requests row (as read from supabase). */
export interface ActionRequestRowLike {
  id: string
  business_id: string
  conversation_id: string
  customer_id: string | null
  action: ActionName
  idempotency_key: string
  parameters: Record<string, unknown>
  parameters_hash: string
  status: ActionStatus
  result: Record<string, unknown> | null
  error: { code: string; message: string } | null
  expires_at: string | null
  executed_at: string | null
  created_at: string
  updated_at: string
}

export interface ActionContext {
  supabase: SupabaseClient
  businessId: string
  conversationId: string
  customerId: string | null
  /** Business member performing the turn (used for audit attribution). */
  userId?: string | null
  /** Defaults to writeAuditLog; injected so tests can observe/spy without env. */
  audit?: (entry: AuditLogEntry) => Promise<void>
  now?: () => Date
  confirmationTtlMs?: number
}

export interface ActionDeps {
  /** Defaults to writeAuditLog; injected so tests can observe/spy without env. */
  audit?: (entry: AuditLogEntry) => Promise<void>
  now?: () => Date
  confirmationTtlMs?: number
}
