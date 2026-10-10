/**
 * Tool: handover_to_human
 *
 * Transfers the conversation to a human agent. Use when the AI cannot handle
 * the request, when the customer explicitly requests a human, or when the
 * situation requires human judgment.
 */

import type { ToolDefinition, ToolContext, ToolResult } from '../types'

async function execute(ctx: ToolContext, params: Record<string, unknown>): Promise<ToolResult> {
  const { supabase, businessId, conversationId } = ctx
  const reason = params.reason ? String(params.reason) : 'Customer requested human assistance'

  // Update conversation status to escalated
  const { error } = await supabase
    .from('ai_conversations')
    .update({
      status: 'escalated',
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversationId)
    .eq('business_id', businessId)

  if (error) {
    return {
      success: false,
      error: `Failed to escalate conversation: ${error.message}`,
    }
  }

  return {
    success: true,
    data: {
      escalated: true,
      reason,
      message: 'This conversation has been transferred to a human agent. Someone will follow up shortly.',
    },
  }
}

export const handoverToHuman: ToolDefinition = {
  name: 'handover_to_human',
  description: 'Transfers the conversation to a human agent. Use when you cannot answer the question, when the customer requests a human, or when the situation requires human judgment.',
  category: 'human',
  requiresManager: false,
  parameterSchema: {
    type: 'object',
    properties: {
      reason: { type: 'string', description: 'Reason for the handover' },
    },
    required: [],
  },
  execute,
}
