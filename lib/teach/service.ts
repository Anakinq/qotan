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
import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

import { applyKnowledgeProposal } from './applicator'
import { parseTeachingInstruction } from './parser'
import type { KnowledgeProposal, ParsedTeachingInstruction, TeachContext, TeachResult } from './types'
import { validateProposalForConfirmation, validateTeachingInstruction } from './validator'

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
  const { supabase, admin, businessId, userId, conversationId } = ctx

  // Get AI provider for instruction parsing via the gateway
  const { createGateway } = await import('@/lib/ai/gateway')

  const provider = createGateway()
  if (!provider || !provider.available) {
    return { ok: false, error: 'AI provider not configured', code: 'INVALID_INSTRUCTION' }
  }

  const modelConfig = getAiModelConfig()

  // Step 1: Parse natural language instruction
  const parseResult = await parseTeachingInstruction(message, provider, modelConfig.model)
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

    return { ok: false, error: 'Proposal has expired', code: 'PROPOSAL_EXPIRED' }
  }

  // Step 4: Re-validate before confirmation
  const validation = await validateProposalForConfirmation(supabase, proposal as KnowledgeProposal)
  if (!validation.ok) {
    return { ok: false, error: validation.error || 'Validation failed', code: validation.code || 'VALIDATION_FAILED' }
  }

  // Step 5: Mark as confirmed
  const { error: updateError } = await supabase
    .from('knowledge_proposals')
    .update({
      status: 'confirmed',
      confirmed_at: new Date().toISOString(),
      confirmed_by: userId,
    })
    .eq('id', proposalId)
    .eq('business_id', businessId)

  if (updateError) {
    logger.error('Failed to confirm proposal', { proposalId, businessId, error: updateError.message })
    return { ok: false, error: 'Failed to confirm proposal', code: 'PROPOSAL_NOT_FOUND' }
  }

  // Step 6: Apply the mutation
  const applicationResult = await applyKnowledgeProposal(admin, proposal as KnowledgeProposal, userId)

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
