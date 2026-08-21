/**
 * Phase 13: Teach QOTAN — Proposal Applicator.
 *
 * Applies confirmed knowledge proposals to the authoritative business data.
 * The applicator is the ONLY place where knowledge mutations happen.
 *
 * Safety guarantees:
 * - Only applies confirmed proposals
 * - Re-validates proposal state before mutation
 * - Records old/new values for audit
 * - Handles errors gracefully
 * - Uses the admin client for mutations (bypasses RLS for server-controlled writes)
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

import type { ApplicationResult, KnowledgeArea, KnowledgeProposal } from './types'

// =============================================================================
// Applicator Functions
// =============================================================================

/**
 * Apply a confirmed knowledge proposal to the database.
 */
export async function applyKnowledgeProposal(
  admin: SupabaseClient,
  proposal: KnowledgeProposal,
  appliedBy: string,
): Promise<ApplicationResult> {
  const appliedAt = new Date().toISOString()

  try {
    // Double-check proposal is still confirmed
    const { data: currentProposal, error: fetchError } = await admin
      .from('knowledge_proposals')
      .select('status')
      .eq('id', proposal.id)
      .eq('business_id', proposal.business_id)
      .maybeSingle()

    if (fetchError || !currentProposal) {
      return { success: false, appliedAt, error: { code: 'PROPOSAL_NOT_FOUND', message: 'Proposal not found' } }
    }

    if (currentProposal.status !== 'confirmed') {
      return { success: false, appliedAt, error: { code: 'PROPOSAL_NOT_PENDING', message: `Proposal is ${currentProposal.status}, not confirmed` } }
    }

    // Apply the mutation based on knowledge area
    const mutationResult = await applyMutation(admin, proposal)

    if (!mutationResult.success) {
      return { success: false, appliedAt, error: mutationResult.error }
    }

    // Record audit log
    await writeAuditLog({
      userId: appliedBy,
      businessId: proposal.business_id,
      action: `teach.${proposal.knowledge_area}.${proposal.operation}.applied`,
      tableName: proposal.knowledge_area === 'products' ? 'products' :
                 proposal.knowledge_area === 'hours' ? 'business_hours' :
                 proposal.knowledge_area === 'delivery' ? 'business_delivery' :
                 proposal.knowledge_area === 'payment' ? 'business_payment_info' :
                 proposal.knowledge_area === 'faqs' ? 'business_faqs' :
                 proposal.knowledge_area === 'policies' ? 'business_policies' :
                 proposal.knowledge_area === 'location' ? 'business_profiles' :
                 proposal.knowledge_area === 'inventory' ? 'inventory' : 'products',
      recordId: proposal.target_id,
      oldData: proposal.current_data,
      newData: proposal.proposed_data,
    })

    return { success: true, appliedAt }
  } catch (error) {
    logger.error('Failed to apply knowledge proposal', {
      proposalId: proposal.id,
      businessId: proposal.business_id,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return {
      success: false,
      appliedAt,
      error: { code: 'APPLICATION_FAILED', message: error instanceof Error ? error.message : 'Unknown error' },
    }
  }
}

// =============================================================================
// Mutation Functions
// =============================================================================

interface MutationResult {
  success: boolean
  error?: { code: string; message: string }
}

async function applyMutation(
  admin: SupabaseClient,
  proposal: KnowledgeProposal,
): Promise<MutationResult> {
  const { knowledge_area, operation, target_id, proposed_data, business_id } = proposal

  switch (knowledge_area) {
    case 'products':
      return applyProductMutation(admin, business_id, operation, target_id, proposed_data)
    case 'prices':
      return applyPriceMutation(admin, business_id, target_id, proposed_data)
    case 'inventory':
      return applyInventoryMutation(admin, business_id, target_id, proposed_data)
    case 'hours':
      return applyHoursMutation(admin, business_id, operation, target_id, proposed_data)
    case 'location':
      return applyLocationMutation(admin, business_id, proposed_data)
    case 'delivery':
      return applyDeliveryMutation(admin, business_id, proposed_data)
    case 'payment':
      return applyPaymentMutation(admin, business_id, proposed_data)
    case 'faqs':
      return applyFaqMutation(admin, business_id, operation, target_id, proposed_data)
    case 'policies':
      return applyPolicyMutation(admin, business_id, operation, target_id, proposed_data)
    default:
      return { success: false, error: { code: 'UNSUPPORTED_AREA', message: `Unsupported knowledge area: ${knowledge_area}` } }
  }
}

async function applyProductMutation(
  admin: SupabaseClient,
  businessId: string,
  operation: string,
  targetId: string | null,
  data: Record<string, unknown>,
): Promise<MutationResult> {
  if (operation === 'create') {
    const { error } = await admin.from('products').insert({
      business_id: businessId,
      name: data.name,
      description: data.description || null,
      price: data.price,
      currency: data.currency || 'NGN',
      sku: data.sku || null,
      status: 'active',
      availability: 'available',
    })
    if (error) return { success: false, error: { code: 'INSERT_FAILED', message: error.message } }
    return { success: true }
  }

  if (operation === 'update' && targetId) {
    const updateData: Record<string, unknown> = {}
    if (data.name !== undefined) updateData.name = data.name
    if (data.description !== undefined) updateData.description = data.description
    if (data.price !== undefined) updateData.price = data.price
    if (data.currency !== undefined) updateData.currency = data.currency
    if (data.sku !== undefined) updateData.sku = data.sku

    const { error } = await admin
      .from('products')
      .update(updateData)
      .eq('id', targetId)
      .eq('business_id', businessId)
    if (error) return { success: false, error: { code: 'UPDATE_FAILED', message: error.message } }
    return { success: true }
  }

  if (operation === 'delete' && targetId) {
    const { error } = await admin
      .from('products')
      .update({ status: 'archived' })
      .eq('id', targetId)
      .eq('business_id', businessId)
    if (error) return { success: false, error: { code: 'DELETE_FAILED', message: error.message } }
    return { success: true }
  }

  return { success: false, error: { code: 'INVALID_OPERATION', message: `Invalid product operation: ${operation}` } }
}

async function applyPriceMutation(
  admin: SupabaseClient,
  businessId: string,
  targetId: string | null,
  data: Record<string, unknown>,
): Promise<MutationResult> {
  if (!targetId) {
    return { success: false, error: { code: 'TARGET_REQUIRED', message: 'Target product ID is required for price updates' } }
  }

  const { error } = await admin
    .from('products')
    .update({ price: data.price, ...(data.currency ? { currency: data.currency } : {}) })
    .eq('id', targetId)
    .eq('business_id', businessId)

  if (error) return { success: false, error: { code: 'UPDATE_FAILED', message: error.message } }
  return { success: true }
}

async function applyInventoryMutation(
  admin: SupabaseClient,
  businessId: string,
  targetId: string | null,
  data: Record<string, unknown>,
): Promise<MutationResult> {
  if (!targetId) {
    return { success: false, error: { code: 'TARGET_REQUIRED', message: 'Target product ID is required for inventory updates' } }
  }

  const updateData: Record<string, unknown> = {}
  if (data.quantity !== undefined) updateData.quantity = data.quantity
  if (data.low_stock_threshold !== undefined) updateData.low_stock_threshold = data.low_stock_threshold

  const { error } = await admin
    .from('inventory')
    .update(updateData)
    .eq('product_id', targetId)
    .eq('business_id', businessId)

  if (error) return { success: false, error: { code: 'UPDATE_FAILED', message: error.message } }
  return { success: true }
}

async function applyHoursMutation(
  admin: SupabaseClient,
  businessId: string,
  operation: string,
  targetId: string | null,
  data: Record<string, unknown>,
): Promise<MutationResult> {
  if (operation === 'create') {
    const { error } = await admin.from('business_hours').insert({
      business_id: businessId,
      day_of_week: data.day_of_week,
      open_time: data.open_time,
      close_time: data.close_time,
      is_closed: data.is_closed || false,
    })
    if (error) return { success: false, error: { code: 'INSERT_FAILED', message: error.message } }
    return { success: true }
  }

  if (operation === 'update' && targetId) {
    const updateData: Record<string, unknown> = {}
    if (data.day_of_week !== undefined) updateData.day_of_week = data.day_of_week
    if (data.open_time !== undefined) updateData.open_time = data.open_time
    if (data.close_time !== undefined) updateData.close_time = data.close_time
    if (data.is_closed !== undefined) updateData.is_closed = data.is_closed

    const { error } = await admin
      .from('business_hours')
      .update(updateData)
      .eq('id', targetId)
      .eq('business_id', businessId)
    if (error) return { success: false, error: { code: 'UPDATE_FAILED', message: error.message } }
    return { success: true }
  }

  if (operation === 'delete' && targetId) {
    const { error } = await admin
      .from('business_hours')
      .delete()
      .eq('id', targetId)
      .eq('business_id', businessId)
    if (error) return { success: false, error: { code: 'DELETE_FAILED', message: error.message } }
    return { success: true }
  }

  return { success: false, error: { code: 'INVALID_OPERATION', message: `Invalid hours operation: ${operation}` } }
}

async function applyLocationMutation(
  admin: SupabaseClient,
  businessId: string,
  data: Record<string, unknown>,
): Promise<MutationResult> {
  const updateData: Record<string, unknown> = {}
  if (data.address !== undefined) updateData.address = data.address
  if (data.city !== undefined) updateData.city = data.city
  if (data.state !== undefined) updateData.state = data.state
  if (data.phone !== undefined) updateData.phone = data.phone
  if (data.email !== undefined) updateData.email = data.email
  if (data.website !== undefined) updateData.website = data.website

  const { error } = await admin
    .from('business_profiles')
    .update(updateData)
    .eq('business_id', businessId)

  if (error) return { success: false, error: { code: 'UPDATE_FAILED', message: error.message } }
  return { success: true }
}

async function applyDeliveryMutation(
  admin: SupabaseClient,
  businessId: string,
  data: Record<string, unknown>,
): Promise<MutationResult> {
  const updateData: Record<string, unknown> = {}
  if (data.delivery_available !== undefined) updateData.delivery_available = data.delivery_available
  if (data.delivery_fee !== undefined) updateData.delivery_fee = data.delivery_fee
  if (data.free_delivery_threshold !== undefined) updateData.free_delivery_threshold = data.free_delivery_threshold
  if (data.estimated_minutes !== undefined) updateData.estimated_minutes = data.estimated_minutes

  const { error } = await admin
    .from('business_delivery')
    .update(updateData)
    .eq('business_id', businessId)

  if (error) return { success: false, error: { code: 'UPDATE_FAILED', message: error.message } }
  return { success: true }
}

async function applyPaymentMutation(
  admin: SupabaseClient,
  businessId: string,
  data: Record<string, unknown>,
): Promise<MutationResult> {
  const updateData: Record<string, unknown> = {}
  if (data.accepted_methods !== undefined) updateData.accepted_methods = data.accepted_methods
  if (data.payment_instructions !== undefined) updateData.payment_instructions = data.payment_instructions

  const { error } = await admin
    .from('business_payment_info')
    .update(updateData)
    .eq('business_id', businessId)

  if (error) return { success: false, error: { code: 'UPDATE_FAILED', message: error.message } }
  return { success: true }
}

async function applyFaqMutation(
  admin: SupabaseClient,
  businessId: string,
  operation: string,
  targetId: string | null,
  data: Record<string, unknown>,
): Promise<MutationResult> {
  if (operation === 'create') {
    const { error } = await admin.from('business_faqs').insert({
      business_id: businessId,
      question: data.question,
      answer: data.answer,
      category: data.category || null,
      is_active: true,
    })
    if (error) return { success: false, error: { code: 'INSERT_FAILED', message: error.message } }
    return { success: true }
  }

  if (operation === 'update' && targetId) {
    const updateData: Record<string, unknown> = {}
    if (data.question !== undefined) updateData.question = data.question
    if (data.answer !== undefined) updateData.answer = data.answer
    if (data.category !== undefined) updateData.category = data.category

    const { error } = await admin
      .from('business_faqs')
      .update(updateData)
      .eq('id', targetId)
      .eq('business_id', businessId)
    if (error) return { success: false, error: { code: 'UPDATE_FAILED', message: error.message } }
    return { success: true }
  }

  if (operation === 'delete' && targetId) {
    const { error } = await admin
      .from('business_faqs')
      .update({ is_active: false })
      .eq('id', targetId)
      .eq('business_id', businessId)
    if (error) return { success: false, error: { code: 'DELETE_FAILED', message: error.message } }
    return { success: true }
  }

  return { success: false, error: { code: 'INVALID_OPERATION', message: `Invalid FAQ operation: ${operation}` } }
}

async function applyPolicyMutation(
  admin: SupabaseClient,
  businessId: string,
  operation: string,
  targetId: string | null,
  data: Record<string, unknown>,
): Promise<MutationResult> {
  if (operation === 'create') {
    const { error } = await admin.from('business_policies').insert({
      business_id: businessId,
      type: data.type || 'other',
      title: data.title,
      content: data.content,
      is_active: true,
    })
    if (error) return { success: false, error: { code: 'INSERT_FAILED', message: error.message } }
    return { success: true }
  }

  if (operation === 'update' && targetId) {
    const updateData: Record<string, unknown> = {}
    if (data.type !== undefined) updateData.type = data.type
    if (data.title !== undefined) updateData.title = data.title
    if (data.content !== undefined) updateData.content = data.content

    const { error } = await admin
      .from('business_policies')
      .update(updateData)
      .eq('id', targetId)
      .eq('business_id', businessId)
    if (error) return { success: false, error: { code: 'UPDATE_FAILED', message: error.message } }
    return { success: true }
  }

  if (operation === 'delete' && targetId) {
    const { error } = await admin
      .from('business_policies')
      .update({ is_active: false })
      .eq('id', targetId)
      .eq('business_id', businessId)
    if (error) return { success: false, error: { code: 'DELETE_FAILED', message: error.message } }
    return { success: true }
  }

  return { success: false, error: { code: 'INVALID_OPERATION', message: `Invalid policy operation: ${operation}` } }
}
