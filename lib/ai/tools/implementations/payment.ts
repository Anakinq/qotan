/**
 * Tool: get_payment_methods
 *
 * Returns the accepted payment methods and payment instructions.
 */

import type { ToolDefinition, ToolContext, ToolResult } from '../types'

async function execute(ctx: ToolContext, _params: Record<string, unknown>): Promise<ToolResult> {
  const { supabase, businessId } = ctx

  const { data } = await supabase
    .from('business_payment_info')
    .select('*')
    .eq('business_id', businessId)
    .maybeSingle()

  if (!data) {
    return {
      success: true,
      data: {
        hasPaymentInfo: false,
        methods: [],
        message: 'No payment information configured.',
      },
    }
  }

  return {
    success: true,
    data: {
      hasPaymentInfo: true,
      methods: data.accepted_methods ?? [],
      bankName: data.bank_name ?? null,
      accountName: data.account_name ?? null,
      accountNumber: data.account_number ? `****${data.account_number.slice(-4)}` : null,
      instructions: data.payment_instructions ?? null,
    },
  }
}

export const getPaymentMethods: ToolDefinition = {
  name: 'get_payment_methods',
  description: 'Returns accepted payment methods and bank transfer details. Use when the customer asks how to pay, what payment methods are accepted, or for bank details.',
  category: 'operations',
  requiresManager: false,
  parameterSchema: {
    type: 'object',
    properties: {},
    required: [],
  },
  execute,
}
