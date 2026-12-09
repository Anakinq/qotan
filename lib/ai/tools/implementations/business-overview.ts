/**
 * Tool: get_business_overview
 *
 * Returns a comprehensive overview of the business — name, description, products,
 * hours, delivery, payment, and policies. Used for general "tell me about the
 * business" type queries.
 */

import type { ToolDefinition, ToolContext, ToolResult } from '../types'

async function execute(ctx: ToolContext, _params: Record<string, unknown>): Promise<ToolResult> {
  const { supabase, businessId } = ctx

  const [profileRes, hoursRes, deliveryRes, deliveryZonesRes, paymentRes, productsRes] = await Promise.all([
    supabase.from('business_profiles').select('*').eq('business_id', businessId).maybeSingle(),
    supabase.from('business_hours').select('*').eq('business_id', businessId).order('day_of_week'),
    supabase.from('business_delivery').select('*').eq('business_id', businessId).maybeSingle(),
    supabase.from('business_delivery_zones').select('name, is_active').eq('business_id', businessId).eq('is_active', true),
    supabase.from('business_payment_info').select('*').eq('business_id', businessId).maybeSingle(),
    supabase.from('products').select('id, name, price, currency, status').eq('business_id', businessId).eq('status', 'active').order('name'),
  ])

  const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

  const overview: Record<string, unknown> = {
    name: profileRes.data?.name,
    description: profileRes.data?.description,
    address: [profileRes.data?.address, profileRes.data?.city, profileRes.data?.state].filter(Boolean).join(', ') || null,
    phone: profileRes.data?.phone,
    email: profileRes.data?.email,
    hours: (hoursRes.data ?? []).map((h) => ({
      day: dayNames[h.day_of_week - 1],
      open: h.is_closed ? null : h.open_time,
      close: h.is_closed ? null : h.close_time,
      isClosed: h.is_closed,
    })),
    delivery: {
      available: deliveryRes.data?.delivery_available ?? false,
      fee: deliveryRes.data?.delivery_fee ?? null,
      estimatedMinutes: deliveryRes.data?.estimated_minutes ?? null,
      zones: (deliveryZonesRes.data ?? []).map((z) => z.name),
    },
    payment: {
      methods: paymentRes.data?.accepted_methods ?? [],
      instructions: paymentRes.data?.payment_instructions ?? null,
    },
    productCount: (productsRes.data ?? []).length,
    products: (productsRes.data ?? []).slice(0, 20).map((p) => ({
      name: p.name,
      price: p.price,
      currency: p.currency,
    })),
  }

  return { success: true, data: overview }
}

export const getBusinessOverview: ToolDefinition = {
  name: 'get_business_overview',
  description: 'Returns a comprehensive overview of the business including name, description, location, hours, delivery, payment methods, and products. Use when the user asks about the business generally.',
  category: 'business',
  requiresManager: false,
  parameterSchema: {
    type: 'object',
    properties: {},
    required: [],
  },
  execute,
}
