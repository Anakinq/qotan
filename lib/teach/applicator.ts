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
  // targetId may be product name fallback via _product_id; resolve product id if needed
  let productId = targetId
  if (!productId) {
    return { success: false, error: { code: 'TARGET_REQUIRED', message: 'Target product ID is required for inventory updates' } }
  }
  // If targetId looks like a name (not uuid), lookup product
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (!uuidRe.test(productId)) {
    const { data: prod } = await admin.from('products').select('id').eq('business_id', businessId).ilike('name', `%${productId}%`).maybeSingle()
    if (!prod) return { success: false, error: { code: 'TARGET_NOT_FOUND', message: `Product not found: ${productId}` } }
    productId = prod.id as string
  }

  // Support both absolute quantity and delta
  let newQty: number | null = null
  let delta: number | null = null
  if (data.delta !== undefined) delta = Number(data.delta)
  else if (data.quantity !== undefined) newQty = Number(data.quantity)
  else if (data.low_stock_threshold === undefined) return { success: false, error: { code: 'INVALID_FIELDS', message: 'No fields to update' } }

  const { data: existing } = await admin.from('inventory').select('product_id, quantity').eq('product_id', productId).eq('business_id', businessId).maybeSingle()
  const prevQty = (existing as { quantity?: number })?.quantity ?? 0
  if (delta !== null) {
    newQty = prevQty + delta
    if (newQty < 0) newQty = 0
  }
  if (newQty !== null && newQty < 0) return { success: false, error: { code: 'INVALID_FIELDS', message: 'Quantity cannot be negative' } }

  const upsertPayload: Record<string, unknown> = { business_id: businessId, product_id: productId }
  if (newQty !== null) upsertPayload.quantity = newQty
  else upsertPayload.quantity = prevQty
  upsertPayload.low_stock_threshold = (data.low_stock_threshold as number) ?? 5
  if (newQty === null && data.low_stock_threshold === undefined) return { success: false, error: { code: 'INVALID_FIELDS', message: 'No fields to update' } }

  const { error } = await admin
    .from('inventory')
    .upsert(upsertPayload, { onConflict: 'product_id' })
  if (error) return { success: false, error: { code: 'UPDATE_FAILED', message: error.message } }
  // Record movement
  const finalQty = (newQty !== null ? newQty : prevQty) as number
  try {
    await admin.from('inventory_movements').insert({
      business_id: businessId,
      product_id: productId,
      previous_quantity: prevQty,
      new_quantity: finalQty,
      change: finalQty - prevQty,
      type: delta !== null ? (delta > 0 ? 'RESTOCK' : 'SALE') : 'CORRECTION',
      reason: 'teach_inventory_update',
    })
  } catch { /* non-fatal */ }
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
    // If day_of_week missing but we have close_time, treat as bulk create for all weekdays 1-6
    if (data.day_of_week === undefined && (data.close_time || data.open_time)) {
      const openTime = (data.open_time as string) || '08:00'
      const closeTime = (data.close_time as string) || '22:00'
      for (let dow = 1; dow <= 6; dow++) {
        const { error } = await admin.from('business_hours').upsert({
          business_id: businessId,
          day_of_week: dow,
          open_time: openTime,
          close_time: closeTime,
          is_closed: false,
        }, { onConflict: 'business_id,day_of_week,open_time,close_time' })
        if (error) return { success: false, error: { code: 'INSERT_FAILED', message: error.message } }
      }
      // Ensure Sunday closed or keep existing
      return { success: true }
    }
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

  if (operation === 'update') {
    const updateData: Record<string, unknown> = {}
    if (data.day_of_week !== undefined) updateData.day_of_week = data.day_of_week
    if (data.open_time !== undefined) updateData.open_time = data.open_time
    if (data.close_time !== undefined) updateData.close_time = data.close_time
    if (data.is_closed !== undefined) updateData.is_closed = data.is_closed
    if (Object.keys(updateData).length === 0) return { success: false, error: { code: 'INVALID_FIELDS', message: 'No fields to update' } }

    // Bulk update: if no targetId and only close_time/open_time supplied, update all open days
    if (!targetId && (data.close_time || data.open_time)) {
      const { error } = await admin
        .from('business_hours')
        .update(updateData)
        .eq('business_id', businessId)
        .eq('is_closed', false)
      if (error) return { success: false, error: { code: 'UPDATE_FAILED', message: error.message } }
      // If no rows updated, create default hours for weekdays
      const { count } = await admin.from('business_hours').select('id', { count: 'exact', head: true }).eq('business_id', businessId)
      if (!count || count === 0) {
        for (let dow = 1; dow <= 6; dow++) {
          await admin.from('business_hours').insert({
            business_id: businessId,
            day_of_week: dow,
            open_time: (updateData.open_time as string) || '08:00',
            close_time: (updateData.close_time as string) || '22:00',
            is_closed: false,
          })
        }
      }
      return { success: true }
    }
    if (targetId) {
      const { error } = await admin
        .from('business_hours')
        .update(updateData)
        .eq('id', targetId)
        .eq('business_id', businessId)
      if (error) return { success: false, error: { code: 'UPDATE_FAILED', message: error.message } }
      return { success: true }
    }
    // Fallback: update all
    const { error } = await admin.from('business_hours').update(updateData).eq('business_id', businessId)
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
  if (Object.keys(updateData).length === 0) return { success: false, error: { code: 'INVALID_FIELDS', message: 'No fields to update' } }

  // Upsert: if row missing, insert; otherwise update
  const { data: existing } = await admin.from('business_profiles').select('business_id').eq('business_id', businessId).maybeSingle()
  if (!existing) {
    const { error } = await admin.from('business_profiles').insert({ business_id: businessId, ...updateData })
    if (error) return { success: false, error: { code: 'INSERT_FAILED', message: error.message } }
    return { success: true }
  }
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
  // Extract zones if present (array of zone names)
  const zones = Array.isArray(data.zones) ? (data.zones as string[]) : null
  if (Object.keys(updateData).length === 0 && !zones) return { success: false, error: { code: 'INVALID_FIELDS', message: 'No fields to update' } }

  const { data: existing } = await admin.from('business_delivery').select('business_id').eq('business_id', businessId).maybeSingle()
  if (!existing) {
    const { error } = await admin.from('business_delivery').insert({ business_id: businessId, delivery_available: true, ...updateData })
    if (error) return { success: false, error: { code: 'INSERT_FAILED', message: error.message } }
  } else if (Object.keys(updateData).length > 0) {
    // Ensure delivery_available true when fee is set
    if (data.delivery_fee !== undefined) (updateData as Record<string, unknown>).delivery_available = true
    const { error } = await admin
      .from('business_delivery')
      .update(updateData)
      .eq('business_id', businessId)
    if (error) return { success: false, error: { code: 'UPDATE_FAILED', message: error.message } }
  }

  // Handle delivery zones when provided (e.g., "We now deliver to Ikeja and Lekki")
  if (zones && zones.length > 0) {
    for (const zoneName of zones) {
      const name = zoneName.trim().slice(0, 120)
      if (!name) continue
      const { error } = await admin.from('business_delivery_zones').upsert(
        { business_id: businessId, name, is_active: true, fee: 0 },
        { onConflict: 'business_id,name' }
      )
      if (error) return { success: false, error: { code: 'INSERT_FAILED', message: error.message } }
    }
    // Enable delivery overall when zones added
    await admin.from('business_delivery').upsert({ business_id: businessId, delivery_available: true }, { onConflict: 'business_id' })
  }
  // Handle removal of zones
  const removeZones = Array.isArray(data.remove_zones) ? (data.remove_zones as string[]) : null
  if (removeZones && removeZones.length > 0) {
    for (const zoneName of removeZones) {
      const name = zoneName.trim()
      const { error } = await admin.from('business_delivery_zones').update({ is_active: false }).eq('business_id', businessId).ilike('name', name)
      if (error) return { success: false, error: { code: 'UPDATE_FAILED', message: error.message } }
    }
  }
  return { success: true }
}

async function applyPaymentMutation(
  admin: SupabaseClient,
  businessId: string,
  data: Record<string, unknown>,
): Promise<MutationResult> {
  // Handle removal: fetch existing, filter
  if (Array.isArray(data.remove_methods)) {
    const { data: existing } = await admin.from('business_payment_info').select('accepted_methods').eq('business_id', businessId).maybeSingle()
    const current = ((existing as { accepted_methods?: string[] } | null)?.accepted_methods ?? []) as string[]
    const toRemove = (data.remove_methods as string[]).map((s) => s.toLowerCase())
    const next = current.filter((m) => !toRemove.includes(m.toLowerCase()))
    const { error } = await admin.from('business_payment_info').upsert({ business_id: businessId, accepted_methods: next }, { onConflict: 'business_id' })
    if (error) return { success: false, error: { code: 'UPDATE_FAILED', message: error.message } }
    return { success: true }
  }
  const updateData: Record<string, unknown> = {}
  if (data.accepted_methods !== undefined) updateData.accepted_methods = data.accepted_methods
  if (data.payment_instructions !== undefined) updateData.payment_instructions = data.payment_instructions
  if (Object.keys(updateData).length === 0) return { success: false, error: { code: 'INVALID_FIELDS', message: 'No fields to update' } }

  const { data: existing } = await admin.from('business_payment_info').select('business_id').eq('business_id', businessId).maybeSingle()
  if (!existing) {
    const { error } = await admin.from('business_payment_info').insert({ business_id: businessId, ...updateData })
    if (error) return { success: false, error: { code: 'INSERT_FAILED', message: error.message } }
    return { success: true }
  }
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
