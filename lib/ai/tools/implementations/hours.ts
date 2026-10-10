/**
 * Tool: get_business_hours
 *
 * Returns the business's opening hours and current open/closed status.
 */

import type { ToolDefinition, ToolContext, ToolResult } from '../types'

async function execute(ctx: ToolContext, _params: Record<string, unknown>): Promise<ToolResult> {
  const { supabase, businessId } = ctx

  const [hoursRes, openStatusRes] = await Promise.all([
    supabase.from('business_hours').select('day_of_week, open_time, close_time, is_closed, label').eq('business_id', businessId).order('day_of_week'),
    supabase.rpc('is_business_open', { p_business_id: businessId }),
  ])

  const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

  const hours = (hoursRes.data ?? []).map((h) => ({
    day: dayNames[h.day_of_week - 1],
    open: h.is_closed ? null : h.open_time,
    close: h.is_closed ? null : h.close_time,
    isClosed: h.is_closed,
    label: h.label,
  }))

  return {
    success: true,
    data: {
      hours,
      isOpenNow: (openStatusRes.data as { open: boolean } | null)?.open ?? null,
      hasHours: hours.length > 0,
    },
  }
}

export const getBusinessHours: ToolDefinition = {
  name: 'get_business_hours',
  description: 'Returns the business opening hours and whether the business is currently open. Use when the customer asks about opening hours, when the business is open, or what time they close.',
  category: 'operations',
  requiresManager: false,
  parameterSchema: {
    type: 'object',
    properties: {},
    required: [],
  },
  execute,
}
