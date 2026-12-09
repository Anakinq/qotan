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

import type { KnowledgeArea, KnowledgeProposal, ParsedTeachingInstruction } from './types'
import { logger } from '@/lib/logger'
import { escapeLikePattern } from '@/lib/retrieval/matching'

// =============================================================================
// Validation Result
// =============================================================================

export interface ValidationResult {
  ok: boolean
  error?: string
  code?: 'TARGET_NOT_FOUND' | 'STALE_PROPOSAL' | 'CONFLICT_DETECTED' | 'INVALID_FIELDS' | 'AMBIGUOUS_TARGET'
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

    // Store current data for conflict detection — handle inventory/product_id and singleton cases
    if (targetResult.currentData) {
      const cur = targetResult.currentData
      instruction.target_id = target_id || (cur.id as string) || (cur._product_id as string) || (cur.product_id as string) || undefined
    }

    // Check for conflicting active proposals (skip for null target_id bulk hours etc)
    if (instruction.target_id) {
      const conflictResult = await checkConflictingProposals(
        supabase,
        businessId,
        knowledge_area,
        instruction.target_id,
      )
      if (!conflictResult.ok) {
        return conflictResult
      }
    }

    // For update operations, validate fields are compatible with current data
    if (operation === 'update' && targetResult.currentData) {
      const fieldValidation = validateFieldsForUpdate(knowledge_area, fields, targetResult.currentData)
      if (!fieldValidation.ok) {
        return fieldValidation
      }
    }

    return { ok: true, currentData: targetResult.currentData }
  }

  // For create operations, validate required fields and duplicates
  if (operation === 'create') {
    const fieldValidation = validateFieldsForCreate(knowledge_area, fields)
    if (!fieldValidation.ok) {
      return fieldValidation
    }
    // Duplicate product check: if product with same name already exists,
    // convert to update instead of rejecting
    if (knowledge_area === 'products' && typeof fields.name === 'string') {
      const existingResult = await findProductMatches(supabase, businessId, fields.name)
      if (existingResult.error) return existingResult.error
      if (existingResult.product) {
        // Convert the instruction to an update of the existing product
        const existingRecord = existingResult.product
        instruction.operation = 'update'
        instruction.target_id = existingRecord.id as string
        instruction.target_name = (existingRecord.name as string) || fields.name
        // Merge provided fields into the existing record for the proposal
        const currentData: Record<string, unknown> = {}
        for (const key of Object.keys(existingRecord)) {
          if (key !== 'id' && key !== 'business_id' && key !== 'created_at' && key !== 'updated_at') {
            currentData[key] = existingRecord[key]
          }
        }
        return { ok: true, currentData }
      }
    }
  }

  return { ok: true }
}

/**
 * Validate that the target entity exists for update/delete operations.
 * Handles singleton tables, inventory via product lookup, and fuzzy product matching.
 */
async function validateTargetExists(
  supabase: SupabaseClient,
  businessId: string,
  knowledgeArea: KnowledgeArea,
  targetId: string | undefined,
  targetName: string,
): Promise<ValidationResult> {
  // Singleton tables: location/delivery/payment are 1:1 with business.
  // Treat missing row as valid for update (applicator will upsert).
  if (['location', 'delivery', 'payment'].includes(knowledgeArea)) {
    const table = knowledgeArea === 'location' ? 'business_profiles' : knowledgeArea === 'delivery' ? 'business_delivery' : 'business_payment_info'
    const { data, error } = await supabase.from(table).select('*').eq('business_id', businessId).maybeSingle()
    if (error) {
      logger.error('Target validation query failed', { businessId, knowledgeArea, error: error.message })
      return { ok: false, error: 'Failed to validate target', code: 'TARGET_NOT_FOUND' }
    }
    if (!data) return { ok: true, currentData: null as unknown as Record<string, unknown> }
    return { ok: true, currentData: data as Record<string, unknown> }
  }

  // Inventory: target is a product name; resolve product then fetch inventory
  if (knowledgeArea === 'inventory') {
    let productId = targetId || null
    let productData: Record<string, unknown> | null = null
    if (targetId) {
      const { data, error } = await supabase.from('products').select('*').eq('id', targetId).eq('business_id', businessId).maybeSingle()
      if (error) return { ok: false, error: 'Failed to validate target', code: 'TARGET_NOT_FOUND' }
      productData = data as Record<string, unknown> | null
      productId = (productData?.id as string) || targetId
    } else {
      // Fuzzy product lookup by name
      const pattern = `%${targetName}%`
      const { data, error } = await supabase.from('products').select('*').eq('business_id', businessId).ilike('name', pattern).limit(5)
      if (error) return { ok: false, error: 'Failed to validate target', code: 'TARGET_NOT_FOUND' }
      if (!data || data.length === 0) return { ok: false, error: `Product not found: ${targetName}`, code: 'TARGET_NOT_FOUND' }
      // Prefer exact case-insensitive match, else first
      const exact = (data as Record<string, unknown>[]).find(r => String(r.name).toLowerCase() === targetName.toLowerCase())
      productData = exact || (data[0] as Record<string, unknown>)
      productId = String(productData.id)
    }
    if (!productData) return { ok: false, error: `Product not found: ${targetName}`, code: 'TARGET_NOT_FOUND' }
    const { data: inv, error: invErr } = await supabase.from('inventory').select('*').eq('business_id', businessId).eq('product_id', productId).maybeSingle()
    if (invErr) return { ok: false, error: 'Failed to validate target', code: 'TARGET_NOT_FOUND' }
    // If inventory row missing, treat as ok with product as current (applicator will create)
    const cur = inv ? (inv as Record<string, unknown>) : { product_id: productId, quantity: 0, business_id: businessId }
    // Store productId for applicator
    ;(cur as Record<string, unknown>)._product_id = productId
    ;(cur as Record<string, unknown>)._product_name = productData.name
    return { ok: true, currentData: cur }
  }

  // Hours: allow bulk update without specific day — treat as valid without target lookup
  if (knowledgeArea === 'hours') {
    if (targetId) {
      const { data, error } = await supabase.from('business_hours').select('*').eq('id', targetId).eq('business_id', businessId).maybeSingle()
      if (error) return { ok: false, error: 'Failed to validate target', code: 'TARGET_NOT_FOUND' }
      if (!data) return { ok: false, error: `Target not found: ${targetName}`, code: 'TARGET_NOT_FOUND' }
      return { ok: true, currentData: data as Record<string, unknown> }
    }
    // Bulk hours update: fetch all hours for stale detection, but don't require single row
    const { data, error } = await supabase.from('business_hours').select('*').eq('business_id', businessId).limit(1).maybeSingle()
    if (error) return { ok: false, error: 'Failed to validate target', code: 'TARGET_NOT_FOUND' }
    // If no hours yet, allow update (will create)
    if (!data) return { ok: true, currentData: null as unknown as Record<string, unknown> }
    return { ok: true, currentData: data as Record<string, unknown> }
  }

  // Standard tables: products, prices, faqs, policies
  const tableMap: Record<string, { table: string; nameField: string }> = {
    products: { table: 'products', nameField: 'name' },
    prices: { table: 'products', nameField: 'name' },
    faqs: { table: 'business_faqs', nameField: 'question' },
    policies: { table: 'business_policies', nameField: 'title' },
  }
  const entry = tableMap[knowledgeArea]
  if (!entry) return { ok: true }

  if (knowledgeArea === 'products' || knowledgeArea === 'prices') {
    const result = await findProductMatches(supabase, businessId, targetName, targetId)
    if (result.error) return result.error
    if (!result.product) {
      return { ok: false, error: `Product not found: ${targetName}`, code: 'TARGET_NOT_FOUND' }
    }
    return { ok: true, currentData: result.product }
  }

  let query = supabase.from(entry.table).select('*').eq('business_id', businessId)
  if (targetId) {
    query = query.eq('id', targetId)
  } else {
    query = query.ilike(entry.nameField, `%${targetName}%`)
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

async function findProductMatches(
  supabase: SupabaseClient,
  businessId: string,
  targetName: string,
  targetId?: string,
): Promise<{ product?: Record<string, unknown>; error?: ValidationResult }> {
  const base = () => supabase.from('products').select('*').eq('business_id', businessId).eq('status', 'active')
  if (targetId) {
    const { data, error } = await base().eq('id', targetId).maybeSingle()
    if (error) return { error: { ok: false, error: 'Failed to validate product target', code: 'TARGET_NOT_FOUND' } }
    return { product: data as Record<string, unknown> | undefined }
  }

  const safeName = escapeLikePattern(targetName.trim())
  const { data: exactMatches, error: exactError } = await base().ilike('name', safeName).limit(10)
  if (exactError) {
    logger.error('Product target lookup failed', { businessId, error: exactError.message })
    return { error: { ok: false, error: 'Failed to validate product target', code: 'TARGET_NOT_FOUND' } }
  }
  const exact = (exactMatches ?? []) as Record<string, unknown>[]
  if (exact.length === 1) return { product: exact[0] }
  if (exact.length > 1) {
    return { error: ambiguousProductResult(exact) }
  }

  const { data: candidates, error } = await base().ilike('name', `%${safeName}%`).limit(10)
  if (error) {
    logger.error('Product candidate lookup failed', { businessId, error: error.message })
    return { error: { ok: false, error: 'Failed to validate product target', code: 'TARGET_NOT_FOUND' } }
  }
  const matches = (candidates ?? []) as Record<string, unknown>[]
  if (matches.length === 1) return { product: matches[0] }
  if (matches.length > 1) return { error: ambiguousProductResult(matches) }
  return {}
}

function ambiguousProductResult(products: Record<string, unknown>[]): ValidationResult {
  const names = products.map((product) => String(product.name ?? '')).filter(Boolean).slice(0, 5)
  return {
    ok: false,
    error: `More than one product matches. Which one do you mean: ${names.join(', ')}?`,
    code: 'AMBIGUOUS_TARGET',
  }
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
  _currentData: Record<string, unknown>,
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
      if (fields.delta !== undefined && typeof fields.delta !== 'number') {
        return { ok: false, error: 'Delta must be a number', code: 'INVALID_FIELDS' }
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
