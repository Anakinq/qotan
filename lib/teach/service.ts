/**
 * Phase 13: Teach QOTAN — Service.
 *
 * Orchestrates the teach flow: vendor instruction → proposal → confirmation → mutation.
 * This is the main entry point for the teach module.
 *
 * Flow:
 * 1. Parse natural language instruction
 * 2. Validate against business rules
 * 3. Create proposal (requires confirmation)
 * 4. On confirmation: re-validate and apply mutation
 * 5. Record audit log
 * 6. Retrieval immediately sees updated knowledge
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { getAiModelConfig } from '@/lib/ai/config'
// import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

import { applyKnowledgeProposal } from './applicator'
import { parseTeachingInstruction, teachingNeedsConversationContext } from './parser'
import type { KnowledgeProposal, ParsedTeachingInstruction, TeachContext, TeachResult } from './types'
import { validateProposalForConfirmation, validateTeachingInstruction } from './validator'
import { resolveProductReference, rewriteProductReference } from './product-reference'

// =============================================================================
// Service Functions
// =============================================================================

/**
 * Create a knowledge proposal from a natural language instruction.
 * This is the main entry point for vendor teaching.
 */
export async function createKnowledgeProposal(
  ctx: TeachContext,
  message: string,
): Promise<TeachResult> {
  const { supabase, businessId, userId, conversationId } = ctx
  let instructionMessage = message

  if (teachingNeedsConversationContext(message)) {
    const { data: products, error } = await supabase
      .from('products')
      .select('id, name')
      .eq('business_id', businessId)
      .eq('status', 'active')
      .order('name', { ascending: true })
      .limit(100)
    if (error) {
      logger.error('Product reference lookup failed', { businessId, error: error.message })
      return { ok: false, error: 'I could not check the current product catalog. Please try again.', code: 'VALIDATION_FAILED' }
    }

    const reference = resolveProductReference(message, ctx.conversationContext ?? [], products ?? [])
    if (reference.kind === 'ambiguous') {
      return {
        ok: false,
        error: `Which product do you mean: ${reference.products.map((product) => product.name).join(', ')}?`,
        code: 'AMBIGUOUS_INSTRUCTION',
      }
    }
    if (reference.kind === 'unresolved') {
      return { ok: false, error: 'Which product are you referring to?', code: 'AMBIGUOUS_INSTRUCTION' }
    }
    instructionMessage = rewriteProductReference(message, reference.product.name)
  }

  // Get AI provider for instruction parsing via the gateway
  const { createGateway } = await import('@/lib/ai/gateway')

  const provider = createGateway()
  const modelConfig = getAiModelConfig()

  // Step 1: Parse natural language instruction — try deterministic fallback even if provider not configured
  let parseResult: Awaited<ReturnType<typeof parseTeachingInstruction>>
  if (!provider || !provider.available) {
    if (teachingNeedsConversationContext(instructionMessage)) {
      return { ok: false, error: 'I can add that, but I need the item name and its price. What should I record?', code: 'AMBIGUOUS_INSTRUCTION' }
    }
    const { deterministicParseForService } = await import('./parser')
    const fallback = deterministicParseForService(instructionMessage)
    if (fallback) parseResult = fallback
    else return { ok: false, error: 'AI provider not configured and instruction requires AI interpretation. Please configure OPENAI_API_KEY or try a simpler command like "We sell 10kg rice for ₦18000".', code: 'INVALID_INSTRUCTION' }
  } else {
    parseResult = await parseTeachingInstruction(instructionMessage, provider, modelConfig.model, ctx.conversationContext)
  }
  if (!parseResult.ok) {
    return { ok: false, error: parseResult.error, code: parseResult.code }
  }

  const instruction = parseResult.instruction

  // Step 2: Validate against business rules
  const validationResult = await validateTeachingInstruction(supabase, businessId, instruction)
  if (!validationResult.ok) {
    return { ok: false, error: validationResult.error || 'Validation failed', code: validationResult.code || 'VALIDATION_FAILED' }
  }

  // Step 3: Create proposal
  const proposal = await insertProposal(supabase, {
    businessId,
    userId,
    conversationId: conversationId || null,
    instruction,
    currentData: validationResult.currentData || null,
  })

  if (!proposal) {
    return { ok: false, error: 'Failed to create proposal', code: 'INVALID_INSTRUCTION' }
  }

  // Step 4: Record audit log
  await writeAuditLog({
    userId,
    businessId,
    action: `teach.${instruction.knowledge_area}.${instruction.operation}.proposed`,
    tableName: 'knowledge_proposals',
    recordId: proposal.id,
    newData: {
      knowledge_area: instruction.knowledge_area,
      operation: instruction.operation,
      target_name: instruction.target_name,
      fields: instruction.fields,
    },
  })

  // Step 5: Generate confirmation message
  const confirmationMessage = buildConfirmationMessage(proposal)

  return { ok: true, proposal, message: confirmationMessage }
}

export async function retargetPendingProductProposal(
  ctx: Pick<TeachContext, 'supabase' | 'businessId'>,
  proposalId: string,
  product: { id: string; name: string; price?: number | null; currency?: string | null },
): Promise<{ ok: boolean; message: string }> {
  const { data, error } = await ctx.supabase
    .from('knowledge_proposals')
    .select('*')
    .eq('id', proposalId)
    .eq('business_id', ctx.businessId)
    .eq('status', 'pending')
    .maybeSingle()
  if (error || !data) return { ok: false, message: 'That proposal is no longer pending. Please start a new request.' }

  const proposal = data as KnowledgeProposal
  if (new Date(proposal.expires_at).getTime() <= Date.now()) {
    await ctx.supabase
      .from('knowledge_proposals')
      .update({ status: 'expired' })
      .eq('id', proposalId)
      .eq('business_id', ctx.businessId)
      .eq('status', 'pending')
    return { ok: false, message: 'That proposal has expired. Please start a new request.' }
  }
  if (!['products', 'prices'].includes(proposal.knowledge_area) || proposal.operation === 'create') {
    return { ok: false, message: 'That clarification does not match the pending change. Please state the change again.' }
  }

  const currentData: Record<string, unknown> = {
    id: product.id,
    name: product.name,
    price: product.price ?? null,
    currency: product.currency ?? 'NGN',
  }
  const { data: updated, error: updateError } = await ctx.supabase
    .from('knowledge_proposals')
    .update({ target_id: product.id, target_name: product.name, current_data: currentData })
    .eq('id', proposalId)
    .eq('business_id', ctx.businessId)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle()
  if (updateError || !updated) return { ok: false, message: 'The pending change was updated by another request. Please review it again.' }

  const requestedPrice = proposal.proposed_data.price
  const requestedPriceText = requestedPrice === undefined ? '' : ` Proposed price: ₦${Number(requestedPrice).toLocaleString()}.`
  const currentPriceText = product.price == null ? '' : ` Current database price: ₦${Number(product.price).toLocaleString()}.`
  return {
    ok: true,
    message: `I updated the existing pending change to refer to ${product.name}.${currentPriceText}${requestedPriceText} Should I save this change?`,
  }
}

/**
 * Confirm a pending knowledge proposal.
 * Re-validates and applies the mutation.
 */
export async function confirmKnowledgeProposal(
  ctx: TeachContext,
  proposalId: string,
): Promise<TeachResult> {
  const { supabase, admin, businessId, userId } = ctx

  // Step 1: Fetch the proposal
  const { data: proposal, error: fetchError } = await supabase
    .from('knowledge_proposals')
    .select('*')
    .eq('id', proposalId)
    .eq('business_id', businessId)
    .maybeSingle()

  if (fetchError || !proposal) {
    return { ok: false, error: 'Proposal not found', code: 'PROPOSAL_NOT_FOUND' }
  }

  // Step 2: Check proposal is pending
  if (proposal.status !== 'pending') {
    return { ok: false, error: `Proposal is ${proposal.status}, not pending`, code: 'PROPOSAL_NOT_PENDING' }
  }

  // Step 3: Check if proposal has expired
  if (new Date(proposal.expires_at) < new Date()) {
    // Mark as expired
    await supabase
      .from('knowledge_proposals')
      .update({ status: 'expired' })
      .eq('id', proposalId)
      .eq('business_id', businessId)
      .eq('status', 'pending')

    return { ok: false, error: 'Proposal has expired', code: 'PROPOSAL_EXPIRED' }
  }

  // Step 4: Re-validate before confirmation
  const validation = await validateProposalForConfirmation(supabase, proposal as KnowledgeProposal)
  if (!validation.ok) {
    return { ok: false, error: validation.error || 'Validation failed', code: validation.code || 'VALIDATION_FAILED' }
  }

  // Step 5: Mark as confirmed
  const { data: claimedProposal, error: updateError } = await supabase
    .from('knowledge_proposals')
    .update({
      status: 'confirmed',
      confirmed_at: new Date().toISOString(),
      confirmed_by: userId,
    })
    .eq('id', proposalId)
    .eq('business_id', businessId)
    .eq('status', 'pending')
    .select('*')
    .maybeSingle()

  if (updateError || !claimedProposal) {
    if (updateError) logger.error('Failed to confirm proposal', { proposalId, businessId, error: updateError.message })
    return { ok: false, error: 'This proposal has already been confirmed or is no longer pending.', code: 'PROPOSAL_NOT_PENDING' }
  }

  // Step 6: Apply the mutation
  const applicationResult = await applyKnowledgeProposal(admin, claimedProposal as KnowledgeProposal, userId)

  // Step 7: Update proposal status based on application result
  if (applicationResult.success) {
    await supabase
      .from('knowledge_proposals')
      .update({
        status: 'applied',
        applied_at: applicationResult.appliedAt,
        applied_by: userId,
      })
      .eq('id', proposalId)
      .eq('business_id', businessId)
      .eq('status', 'applying')

    // Record audit log
    await writeAuditLog({
      userId,
      businessId,
      action: `teach.${proposal.knowledge_area}.${proposal.operation}.applied`,
      tableName: 'knowledge_proposals',
      recordId: proposalId,
      oldData: proposal.current_data,
      newData: proposal.proposed_data,
    })

    return {
      ok: true,
      proposal: { ...proposal, status: 'applied', applied_at: applicationResult.appliedAt, applied_by: userId } as KnowledgeProposal,
      message: `Successfully applied ${proposal.knowledge_area} ${proposal.operation}: ${proposal.target_name}`,
    }
  } else {
    await supabase
      .from('knowledge_proposals')
      .update({
        status: 'failed',
        error: applicationResult.error,
      })
      .eq('id', proposalId)
      .eq('business_id', businessId)
      .eq('status', 'applying')

    return {
      ok: false,
      error: applicationResult.error?.message || 'Failed to apply mutation',
      code: 'APPLICATION_FAILED',
    }
  }
}

/**
 * Reject a pending knowledge proposal.
 */
export async function rejectKnowledgeProposal(
  ctx: TeachContext,
  proposalId: string,
): Promise<TeachResult> {
  const { supabase, businessId, userId } = ctx

  // Fetch the proposal
  const { data: proposal, error: fetchError } = await supabase
    .from('knowledge_proposals')
    .select('*')
    .eq('id', proposalId)
    .eq('business_id', businessId)
    .maybeSingle()

  if (fetchError || !proposal) {
    return { ok: false, error: 'Proposal not found', code: 'PROPOSAL_NOT_FOUND' }
  }

  // Check proposal is pending
  if (proposal.status !== 'pending') {
    return { ok: false, error: `Proposal is ${proposal.status}, not pending`, code: 'PROPOSAL_NOT_PENDING' }
  }

  // Mark as rejected
  const { error: updateError } = await supabase
    .from('knowledge_proposals')
    .update({ status: 'rejected' })
    .eq('id', proposalId)
    .eq('business_id', businessId)

  if (updateError) {
    return { ok: false, error: 'Failed to reject proposal', code: 'PROPOSAL_NOT_FOUND' }
  }

  // Record audit log
  await writeAuditLog({
    userId,
    businessId,
    action: `teach.${proposal.knowledge_area}.${proposal.operation}.rejected`,
    tableName: 'knowledge_proposals',
    recordId: proposalId,
  })

  return {
    ok: true,
    proposal: { ...proposal, status: 'rejected' } as KnowledgeProposal,
    message: `Rejected ${proposal.knowledge_area} ${proposal.operation}: ${proposal.target_name}`,
  }
}

/**
 * List pending proposals for a business.
 */
export async function listPendingProposals(
  supabase: SupabaseClient,
  businessId: string,
): Promise<KnowledgeProposal[]> {
  const { data, error } = await supabase
    .from('knowledge_proposals')
    .select('*')
    .eq('business_id', businessId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })

  if (error) {
    logger.error('Failed to list pending proposals', { businessId, error: error.message })
    return []
  }

  return (data ?? []) as KnowledgeProposal[]
}

/**
 * Get a specific proposal by ID.
 */
export async function getProposal(
  supabase: SupabaseClient,
  businessId: string,
  proposalId: string,
): Promise<KnowledgeProposal | null> {
  const { data, error } = await supabase
    .from('knowledge_proposals')
    .select('*')
    .eq('id', proposalId)
    .eq('business_id', businessId)
    .maybeSingle()

  if (error || !data) {
    return null
  }

  return data as KnowledgeProposal
}

// =============================================================================
// Helper Functions
// =============================================================================

async function insertProposal(
  supabase: SupabaseClient,
  data: {
    businessId: string
    userId: string
    conversationId: string | null
    instruction: ParsedTeachingInstruction
    currentData: Record<string, unknown> | null
  },
): Promise<KnowledgeProposal | null> {
  const { businessId, userId, conversationId, instruction, currentData } = data

  const { data: proposal, error } = await supabase
    .from('knowledge_proposals')
    .insert({
      business_id: businessId,
      user_id: userId,
      conversation_id: conversationId,
      knowledge_area: instruction.knowledge_area,
      operation: instruction.operation,
      target_id: instruction.target_id || null,
      target_name: instruction.target_name,
      proposed_data: instruction.fields,
      current_data: currentData,
      explanation: instruction.explanation,
      status: 'pending',
    })
    .select()
    .single()

  if (error) {
    logger.error('Failed to insert proposal', { businessId, error: error.message })
    return null
  }

  return proposal as KnowledgeProposal
}

function buildConfirmationMessage(proposal: KnowledgeProposal): string {
  const { knowledge_area, operation, target_name, proposed_data, explanation } = proposal

  // Natural confirmation per spec — include key fields nicely formatted
  if (knowledge_area === 'products' && operation === 'create') {
    const name = (proposed_data.name as string) || target_name
    const price = proposed_data.price !== undefined ? `₦${Number(proposed_data.price).toLocaleString()}` : ''
    let m = `I understand. You want to add:\n\nProduct: ${name}`
    if (price) m += `\nPrice: ${price}`
    if (proposed_data.description) m += `\nDetails: ${proposed_data.description}`
    m += `\n\nShould I save this to your business information?`
    return m
  }
  if (knowledge_area === 'prices' && operation === 'update') {
    const price = `₦${Number(proposed_data.price).toLocaleString()}`
    return `Got it. I'll update the price of ${target_name} to ${price}. Should I save that?`
  }
  if (knowledge_area === 'inventory' && operation === 'update') {
    const qty = proposed_data.quantity
    return `Got it — you want to set ${target_name} stock to ${qty}. Should I save that?`
  }
  if (knowledge_area === 'products' && operation === 'delete') {
    return `You want to remove ${target_name} from your catalog. Should I save that?`
  }
  if (knowledge_area === 'hours') {
    const when = proposed_data.close_time ? `closing time to ${proposed_data.close_time}` : proposed_data.open_time ? `opening time to ${proposed_data.open_time}` : 'business hours'
    return `Got it. I'll update your ${when}. Should I save that?`
  }
  if (knowledge_area === 'location') {
    const addr = (proposed_data.address as string) || target_name
    return `I understand. You want to update your address to ${addr}. Should I save that?`
  }
  if (knowledge_area === 'delivery') {
    if (Array.isArray(proposed_data.zones)) {
      return `You want to enable delivery to ${(proposed_data.zones as string[]).join(', ')}. Should I save that?`
    }
    if (proposed_data.delivery_fee !== undefined) return `Got it. I'll update your delivery fee to ₦${Number(proposed_data.delivery_fee).toLocaleString()}. Should I save that?`
    return `I understand. You want to update delivery settings. Should I save that?`
  }
  if (knowledge_area === 'payment') {
    const methods = Array.isArray(proposed_data.accepted_methods) ? (proposed_data.accepted_methods as string[]).join(', ') : ''
    return `You want to update accepted payment methods to ${methods}. Should I save that?`
  }
  if (knowledge_area === 'faqs' || knowledge_area === 'policies') {
    return `I understand. You want to add:\n\n${target_name}\n\n${explanation}\n\nShould I save this?`
  }

  let message = `I've created a proposal to ${operation} the ${knowledge_area} "${target_name}".\n\n`
  message += `Proposed changes:\n`
  for (const [key, value] of Object.entries(proposed_data)) {
    message += `- ${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}\n`
  }
  message += `\nExplanation: ${explanation}\n\n`
  message += `To confirm this change, reply "yes" or "confirm".`
  message += `\nTo reject this change, reply "no" or "reject".`
  return message
}
