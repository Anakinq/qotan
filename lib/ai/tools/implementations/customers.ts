/**
 * Tool: search_customers
 *
 * Searches for customers by name, phone, or email. Manager-only tool.
 */

import type { ToolDefinition, ToolContext, ToolResult } from '../types'
import { escapeLikePattern } from '@/lib/retrieval/matching'

async function execute(ctx: ToolContext, params: Record<string, unknown>): Promise<ToolResult> {
  const { supabase, businessId } = ctx
  const query = String(params.query || '').trim()
  if (!query.trim()) {
    return { success: true, data: { customers: [], count: 0 } }
  }
  const safeQuery = escapeLikePattern(query)

  const { data } = await supabase
    .from('customers')
    .select('id, name, phone, email')
    .eq('business_id', businessId)
    .or(`name.ilike.%${safeQuery}%,phone.ilike.%${safeQuery}%,email.ilike.%${safeQuery}%`)
    .limit(10)

  return {
    success: true,
    data: {
      customers: (data ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        email: c.email,
      })),
      count: (data ?? []).length,
    },
  }
}

export const searchCustomers: ToolDefinition = {
  name: 'search_customers',
  description: 'Searches for customers by name, phone, or email. Manager-only tool for looking up customer information.',
  category: 'customers',
  requiresManager: true,
  parameterSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Customer name, phone, or email to search for' },
    },
    required: ['query'],
  },
  execute,
}
