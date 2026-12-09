/**
 * Tool: get_business_profile
 *
 * Returns the business profile information — name, description, address, contact.
 */

import type { ToolDefinition, ToolContext, ToolResult } from '../types'

async function execute(ctx: ToolContext, _params: Record<string, unknown>): Promise<ToolResult> {
  const { supabase, businessId } = ctx

  const { data } = await supabase
    .from('business_profiles')
    .select('name, description, address, city, state, country, phone, email, website, support_phone, support_email, currency, timezone')
    .eq('business_id', businessId)
    .maybeSingle()

  if (!data) {
    return {
      success: true,
      data: {
        hasProfile: false,
        message: 'No business profile configured.',
      },
    }
  }

  return {
    success: true,
    data: {
      hasProfile: true,
      name: data.name,
      description: data.description,
      address: data.address,
      city: data.city,
      state: data.state,
      country: data.country,
      phone: data.phone,
      email: data.email,
      website: data.website,
      supportPhone: data.support_phone,
      supportEmail: data.support_email,
      currency: data.currency,
      timezone: data.timezone,
    },
  }
}

export const getBusinessProfile: ToolDefinition = {
  name: 'get_business_profile',
  description: 'Returns the business profile including name, description, address, phone, email, and website. Use when the customer asks about the business, where it is located, or how to contact.',
  category: 'business',
  requiresManager: false,
  parameterSchema: {
    type: 'object',
    properties: {},
    required: [],
  },
  execute,
}
