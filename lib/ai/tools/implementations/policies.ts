/**
 * Tool: get_policies
 *
 * Returns business policies (return, refund, cancellation, etc.).
 */

import type { ToolDefinition, ToolContext, ToolResult } from '../types'
import { searchBusinessKnowledge } from '@/lib/knowledge/search'

async function execute(ctx: ToolContext, params: Record<string, unknown>): Promise<ToolResult> {
  const { supabase, businessId } = ctx
  const topic = params.topic ? String(params.topic) : null

  const query = topic || 'return refund cancellation policy'
  const results = await searchBusinessKnowledge(supabase, { businessId, query, limit: 10 })
  const policies = results.filter((r) => r.sourceType === 'policy')

  if (policies.length === 0) {
    return {
      success: true,
      data: {
        hasPolicies: false,
        policies: [],
        message: 'No policies have been configured yet.',
      },
    }
  }

  return {
    success: true,
    data: {
      hasPolicies: true,
      policies: policies.map((p) => ({
        title: p.title,
        content: p.snippet,
        type: p.sourceType,
      })),
    },
  }
}

export const getPolicies: ToolDefinition = {
  name: 'get_policies',
  description: 'Returns business policies such as return, refund, and cancellation policies. Use when the customer asks about returns, refunds, cancellations, or business policies.',
  category: 'operations',
  requiresManager: false,
  parameterSchema: {
    type: 'object',
    properties: {
      topic: { type: 'string', description: 'Specific policy topic to search for (e.g. "return", "refund", "cancellation")' },
    },
    required: [],
  },
  execute,
}
