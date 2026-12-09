/**
 * Tool: get_delivery_information
 *
 * Returns delivery configuration, fees, zones, and estimated times.
 */

import type { ToolDefinition, ToolContext, ToolResult } from '../types'

async function execute(ctx: ToolContext, params: Record<string, unknown>): Promise<ToolResult> {
  const { supabase, businessId } = ctx

  const [deliveryRes, zonesRes] = await Promise.all([
    supabase.from('business_delivery').select('*').eq('business_id', businessId).maybeSingle(),
    supabase.from('business_delivery_zones').select('name, is_active, delivery_fee, estimated_minutes').eq('business_id', businessId).eq('is_active', true).order('name'),
  ])

  const delivery = deliveryRes.data
  const zones = zonesRes.data ?? []

  const checkLocation = params.location ? String(params.location).toLowerCase() : null
  let locationResult: { deliversToLocation: boolean; zoneName?: string } | null = null

  if (checkLocation && zones.length > 0) {
    const matchedZone = zones.find(
      (z) => z.name.toLowerCase().includes(checkLocation) || checkLocation.includes(z.name.toLowerCase()),
    )
    locationResult = {
      deliversToLocation: !!matchedZone,
      zoneName: matchedZone?.name,
    }
  }

  return {
    success: true,
    data: {
      available: delivery?.delivery_available ?? false,
      fee: delivery?.delivery_fee ?? null,
      freeDeliveryThreshold: delivery?.free_delivery_threshold ?? null,
      estimatedMinutes: delivery?.estimated_minutes ?? null,
      notes: delivery?.notes ?? null,
      zones: zones.map((z) => ({
        name: z.name,
        fee: z.delivery_fee,
        estimatedMinutes: z.estimated_minutes,
      })),
      ...(locationResult ? { locationCheck: locationResult } : {}),
      hasDeliveryInfo: !!delivery || zones.length > 0,
    },
  }
}

export const getDeliveryInformation: ToolDefinition = {
  name: 'get_delivery_information',
  description: 'Returns delivery configuration including fees, delivery zones, and estimated delivery times. Optionally checks if delivery is available to a specific location. Use when the customer asks about delivery.',
  category: 'operations',
  requiresManager: false,
  parameterSchema: {
    type: 'object',
    properties: {
      location: { type: 'string', description: 'Optional location name to check delivery availability for' },
    },
    required: [],
  },
  execute,
}
