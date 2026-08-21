/**
 * Phase 13: Teach QOTAN — Proposal Validator.
 *
 * Server-side validation of knowledge proposals before they are applied.
 * Validates against current database state to prevent stale/conflicting updates.
 *
 * Validation rules:
 * - Target entity must exist (for update/delete operations)
 * - Current data snapshot must match (stale proposal detection)
 * - Field values must be valid for the knowledge area
 * - No conflicting active proposals for the same target
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import type { KnowledgeArea, KnowledgeProposal, Operation, ParsedTeachingInstruction } from './types'
import { logger } from '@/lib/logger'

// =============================================================================
// Validation Result
// =============================================================================

export interface ValidationResult {
  ok: boolean
  error?: string
  code?: 'TARGET_NOT_FOUND' | 'STALE_PROPOSAL' | 'CONFLICT_DETECTED' | 'INVALID_FIELDS'
  currentData?: Record<string, unknown>
}

// =============================================================================
// Validation Functions
// =============================================================================

/**
 * Validate a teaching instruction before creating a proposal.
 * Retrieves current data and checks for conflicts.
 */
export async function validateTeachingInstruction(
  supabase: SupabaseClient,
  businessId: string,
  instruction: ParsedTeachingInstruction,
): Promise<ValidationResult> {
  const { knowledge_area, operation, target_id, target_name, fields } = instruction

  // For update/delete operations, validate target exists and get current data
  if (operation === 'update' || operation === 'delete') {
    const targetResult = await validateTargetExists(supabase, businessId, knowledge_area, target_id, target_name)
    if (!targetResult.ok) {
      return targetResult
    }

    // Store current data for conflict detection
    instruction.target_id = target_id || targetResult.currentData?.id as string

    // Check for conflicting active proposals
    const conflictResult = await checkConflictingProposals(
      supabase,
      businessId,
      knowledge_area,
      instruction.target_id!,
    )
    if (!conflictResult.ok) {
      return conflictResult
    }

    // For update operations, validate fields are compatible with current data
    if (operation === 'update') {
      const fieldValidation = validateFieldsForUpdate(knowledge_area, fields, targetResult.currentData!)
      if (!fieldValidation.ok) {
        return fieldValidation
      }
    }

    return { ok: true, currentData: targetResult.currentData }
  }

  // For create operations, validate required fields
  if (operation === 'create') {
    const fieldValidation = validateFieldsForCreate(knowledge_area, fields)
    if (!fieldValidation.ok) {
      return fieldValidation
    }
  }

  return { ok: true }
}

/**
 * Validate that the target entity exists for update/delete operations.
 */
async function validateTargetExists(
  supabase: SupabaseClient,
  businessId: string,
  knowledgeArea: KnowledgeArea,
  targetId: string | undefined,
  targetName: string,
): Promise<ValidationResult> {
  // Map knowledge area to database table and lookup fields
  const tableMap: Record<KnowledgeArea, { table: string; nameField: string }> = {
    products: { table: 'products', nameField: 'name' },
    prices: { table: 'products', nameField: 'name' },
    inventory: { table: 'inventory', nameField: 'product_id' },
    hours: { table: 'business_hours', nameField: 'day_of_week' },
    location: { table: 'business_profiles', nameField: 'business_id' },
    delivery: { table: 'business_delivery', nameField: 'business_id' },
    payment: { table: 'business_payment_info', nameField: 'business_id' },
    faqs: { table: 'business_faqs', nameField: 'question' },
    policies: { table: 'business_policies', nameField: 'title' },
  }

  const { table, nameField } = tableMap[knowledgeArea]

  let query = supabase.from(table).select('*').eq('business_id', businessId)

  if (targetId) {
    query = query.eq('id', targetId)
  } else {
    // For singleton tables (location, delivery, payment), lookup by business_id
    if (['location', 'delivery', 'payment'].includes(knowledgeArea)) {
      // These are 1:1 with business, no additional filter needed
    } else {
      // For other tables, try to find by name
      query = query.ilike(nameField, `%${targetName}%`)
    }
  }

  const { data, error } = await query.maybeSingle()

  if (error) {
    logger.error('Target validation query failed', { businessId, knowledgeArea, targetId, error: error.message })
    return { ok: false, error: 'Failed to validate target', code: 'TARGET_NOT_FOUND' }
  }

  if (!data) {
    return { ok: false, error: `Target not found: ${targetName}`, code: 'TARGET_NOT_FOUND' }
  }

  return { ok: true, currentData: data as Record<string, unknown> }
}

/**
 * Check for conflicting active proposals for the same target.
 */
async function checkConflictingProposals(
  supabase: SupabaseClient,
  businessId: string,
  knowledgeArea: KnowledgeArea,
  targetId: string,
): Promise<ValidationResult> {
  const { data, error } = await supabase
    .from('knowledge_proposals')
    .select('id, proposed_data, created_at')
    .eq('business_id', businessId)
    .eq('knowledge_area', knowledgeArea)
    .eq('target_id', targetId)
    .in('status', ['pending', 'confirmed'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    logger.error('Conflict check query failed', { businessId, knowledgeArea, targetId, error: error.message })
    // Don't block on conflict check failure — allow proposal creation
    return { ok: true }
  }

  if (data) {
    return {
      ok: false,
      error: `Conflicting active proposal exists for this ${knowledgeArea} item. Please wait for the existing proposal to be resolved.`,
      code: 'CONFLICT_DETECTED',
    }
  }

  return { ok: true }
}

/**
 * Validate fields for update operations.
 */
function validateFieldsForUpdate(
  knowledgeArea: KnowledgeArea,
  fields: Record<string, unknown>,
  currentData: Record<string, unknown>,
): ValidationResult {
  // Basic validation — ensure at least one field is being updated
  if (Object.keys(fields).length === 0) {
    return { ok: false, error: 'No fields to update', code: 'INVALID_FIELDS' }
  }

  // Validate specific field types based on knowledge area
  switch (knowledgeArea) {
    case 'products':
      if (fields.price !== undefined && typeof fields.price !== 'number') {
        return { ok: false, error: 'Price must be a number', code: 'INVALID_FIELDS' }
      }
      if (fields.price !== undefined && fields.price < 0) {
        return { ok: false, error: 'Price cannot be negative', code: 'INVALID_FIELDS' }
      }
      break

    case 'prices':
      if (typeof fields.price !== 'number') {
        return { ok: false, error: 'Price must be a number', code: 'INVALID_FIELDS' }
      }
      if (fields.price < 0) {
        return { ok: false, error: 'Price cannot be negative', code: 'INVALID_FIELDS' }
      }
      break

    case 'inventory':
      if (fields.quantity !== undefined && (typeof fields.quantity !== 'number' || fields.quantity < 0)) {
        return { ok: false, error: 'Quantity must be a non-negative number', code: 'INVALID_FIELDS' }
      }
      break

    case 'hours':
      if (fields.open_time !== undefined && typeof fields.open_time !== 'string') {
        return { ok: false, error: 'Open time must be a string in HH:MM format', code: 'INVALID_FIELDS' }
      }
      if (fields.close_time !== undefined && typeof fields.close_time !== 'string') {
        return { ok: false, error: 'Close time must be a string in HH:MM format', code: 'INVALID_FIELDS' }
      }
      break

    case 'delivery':
      if (fields.delivery_fee !== undefined && typeof fields.delivery_fee !== 'number') {
        return { ok: false, error: 'Delivery fee must be a number', code: 'INVALID_FIELDS' }
      }
      if (fields.estimated_minutes !== undefined && typeof fields.estimated_minutes !== 'number') {
        return { ok: false, error: 'Estimated minutes must be a number', code: 'INVALID_FIELDS' }
      }
      break

    case 'payment':
      if (fields.accepted_methods !== undefined && !Array.isArray(fields.accepted_methods)) {
        return { ok: false, error: 'Accepted methods must be an array', code: 'INVALID_FIELDS' }
      }
      break
  }

  return { ok: true }
}

/**
 * Validate fields for create operations.
 */
function validateFieldsForCreate(
  knowledgeArea: KnowledgeArea,
  fields: Record<string, unknown>,
): ValidationResult {
  // Validate required fields based on knowledge area
  switch (knowledgeArea) {
    case 'products':
      if (!fields.name || typeof fields.name !== 'string') {
        return { ok: false, error: 'Product name is required', code: 'INVALID_FIELDS' }
      }
      if (fields.price === undefined || typeof fields.price !== 'number') {
        return { ok: false, error: 'Product price is required', code: 'INVALID_FIELDS' }
      }
      break

    case 'faqs':
      if (!fields.question || typeof fields.question !== 'string') {
        return { ok: false, error: 'FAQ question is required', code: 'INVALID_FIELDS' }
      }
      if (!fields.answer || typeof fields.answer !== 'string') {
        return { ok: false, error: 'FAQ answer is required', code: 'INVALID_FIELDS' }
      }
      break

    case 'policies':
      if (!fields.title || typeof fields.title !== 'string') {
        return { ok: false, error: 'Policy title is required', code: 'INVALID_FIELDS' }
      }
      if (!fields.content || typeof fields.content !== 'string') {
        return { ok: false, error: 'Policy content is required', code: 'INVALID_FIELDS' }
      }
      break
  }

  return { ok: true }
}

/**
 * Validate a proposal before confirmation.
 * Re-checks current data to detect stale proposals.
 */
export async function validateProposalForConfirmation(
  supabase: SupabaseClient,
  proposal: KnowledgeProposal,
): Promise<ValidationResult> {
  // For update operations, re-check current data
  if (proposal.operation === 'update' && proposal.target_id) {
    const targetResult = await validateTargetExists(
      supabase,
      proposal.business_id,
      proposal.knowledge_area,
      proposal.target_id,
      proposal.target_name,
    )

    if (!targetResult.ok) {
      return { ok: false, error: 'Target no longer exists', code: 'TARGET_NOT_FOUND' }
    }

    // Check if current data has changed since proposal was created
    if (proposal.current_data && targetResult.currentData) {
      const hasChanged = detectDataChanges(proposal.current_data, targetResult.currentData)
      if (hasChanged) {
        return {
          ok: false,
          error: 'Business data has changed since this proposal was created. Please recreate the proposal.',
          code: 'STALE_PROPOSAL',
          currentData: targetResult.currentData,
        }
      }
    }
  }

  return { ok: true }
}

/**
 * Detect if data has changed between two snapshots.
 */
function detectDataChanges(
  original: Record<string, unknown>,
  current: Record<string, unknown>,
): boolean {
  // Compare key fields that could affect the proposal
  const fieldsToCompare = Object.keys(original)

  for (const field of fieldsToCompare) {
    if (JSON.stringify(original[field]) !== JSON.stringify(current[field])) {
      return true
    }
  }

  return false
}
