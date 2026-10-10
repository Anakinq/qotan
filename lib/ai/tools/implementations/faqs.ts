/**
 * Tool: get_faqs
 *
 * Returns frequently asked questions and their answers.
 */

import type { ToolDefinition, ToolContext, ToolResult } from '../types'
import { searchBusinessKnowledge } from '@/lib/knowledge/search'

async function execute(ctx: ToolContext, params: Record<string, unknown>): Promise<ToolResult> {
  const { supabase, businessId } = ctx
  const query = params.query ? String(params.query) : 'frequently asked questions'

  const results = await searchBusinessKnowledge(supabase, { businessId, query, limit: 10 })
  const faqs = results.filter((r) => r.sourceType === 'faq')

  return {
    success: true,
    data: {
      faqs: faqs.map((f) => ({
        question: f.title,
        answer: f.snippet,
      })),
      count: faqs.length,
    },
  }
}

export const getFaqs: ToolDefinition = {
  name: 'get_faqs',
  description: 'Returns frequently asked questions and answers. Use when the customer asks a question that might be covered by FAQs, or when searching for general information.',
  category: 'operations',
  requiresManager: false,
  parameterSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Search query to find relevant FAQs' },
    },
    required: [],
  },
  execute,
}
