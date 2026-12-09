/**
 * Phase 13: Teach QOTAN — Types.
 *
 * Defines the knowledge areas, operations, and proposal lifecycle for
 * vendor-driven business knowledge updates.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

// =============================================================================
// Knowledge Areas
// =============================================================================

export const KNOWLEDGE_AREAS = [
  'products',
  'prices',
  'inventory',
  'hours',
  'location',
  'delivery',
  'payment',
  'faqs',
  'policies',
] as const

export type KnowledgeArea = (typeof KNOWLEDGE_AREAS)[number]

// =============================================================================
// Operations
// =============================================================================

export const OPERATIONS = ['create', 'update', 'delete'] as const

export type Operation = (typeof OPERATIONS)[number]

// =============================================================================
// Proposal Status
// =============================================================================

export const PROPOSAL_STATUSES = ['pending', 'confirmed', 'applying', 'rejected', 'expired', 'applied', 'failed'] as const

export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number]

// =============================================================================
// Knowledge Proposal (Database Row)
// =============================================================================

export interface KnowledgeProposal {
  id: string
  business_id: string
  user_id: string
  conversation_id: string | null
  knowledge_area: KnowledgeArea
  operation: Operation
  target_id: string | null
  target_name: string
  proposed_data: Record<string, unknown>
  current_data: Record<string, unknown> | null
  explanation: string
  status: ProposalStatus
  confirmed_at: string | null
  confirmed_by: string | null
  applied_at: string | null
  applied_by: string | null
  error: { code: string; message: string } | null
  expires_at: string
  created_at: string
  updated_at: string
}

// =============================================================================
// Parsed Teaching Instruction (AI Output)
// =============================================================================

export interface ParsedTeachingInstruction {
  knowledge_area: KnowledgeArea
  operation: Operation
  target_name: string
  target_id?: string
  fields: Record<string, unknown>
  explanation: string
}

export interface TeachingConversationTurn {
  role: 'user' | 'assistant'
  content: string
}

// =============================================================================
// Teach Context
// =============================================================================

export interface TeachContext {
  supabase: SupabaseClient
  admin: SupabaseClient
  businessId: string
  userId: string
  conversationId?: string | null
  /** Recent dialogue used only to resolve references such as "that item". */
  conversationContext?: TeachingConversationTurn[]
  /** Existing proposal being clarified; updates must retain its identity. */
  pendingProposalId?: string
}

// =============================================================================
// Teach Result
// =============================================================================

export type TeachResult =
  | { ok: true; proposal: KnowledgeProposal; message: string }
  | { ok: false; error: string; code: TeachErrorCode }

export type TeachErrorCode =
  | 'INVALID_INSTRUCTION'
  | 'AMBIGUOUS_INSTRUCTION'
  | 'UNSUPPORTED_AREA'
  | 'PROPOSAL_NOT_FOUND'
  | 'PROPOSAL_EXPIRED'
  | 'PROPOSAL_NOT_PENDING'
  | 'CONFLICT_DETECTED'
  | 'VALIDATION_FAILED'
  | 'APPLICATION_FAILED'
  | 'UNAUTHORIZED'
  | 'TENANT_VIOLATION'
  | 'TARGET_NOT_FOUND'
  | 'STALE_PROPOSAL'
  | 'INVALID_FIELDS'
  | 'AMBIGUOUS_TARGET'

// =============================================================================
// Proposal Confirmation Result
// =============================================================================

export type ConfirmationResult =
  | { ok: true; proposal: KnowledgeProposal; message: string }
  | { ok: false; error: string; code: TeachErrorCode }

// =============================================================================
// Application Result
// =============================================================================

export interface ApplicationResult {
  success: boolean
  appliedAt: string
  error?: { code: string; message: string }
}
