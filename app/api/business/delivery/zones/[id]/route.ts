import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { deliveryZoneUpdateSchema } from '@/lib/validation/schemas'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ id: string }>
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const parsed = deliveryZoneUpdateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid zone payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const input = parsed.data
    const updates: Record<string, unknown> = {}
    if (input.name !== undefined) updates.name = input.name
    if (input.fee !== undefined) updates.fee = input.fee
    if (input.freeDeliveryThreshold !== undefined) updates.free_delivery_threshold = input.freeDeliveryThreshold
    if (input.estimatedMinutes !== undefined) updates.estimated_minutes = input.estimatedMinutes
    if (input.isActive !== undefined) updates.is_active = input.isActive

    const supabase = await createServerSupabaseClient()

    const { data: zone, error } = await supabase
      .from('business_delivery_zones')
      .update(updates)
      .eq('id', id)
      .eq('business_id', businessId)
      .select('*')
      .single()

    if (error || !zone) {
      if (error?.code === '23505') {
        return NextResponse.json({ error: 'A zone with this name already exists' }, { status: 409 })
      }
      logger.error('Delivery zone update failed', { businessId, zoneId: id, error: error?.message })
      return NextResponse.json({ error: 'Unable to update delivery zone' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, message: 'Delivery zone updated', data: zone })
  } catch (err) {
    logger.error('Update delivery zone error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update delivery zone' }, { status: 500 })
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    if (auth.role !== 'owner' && auth.role !== 'admin') {
      return NextResponse.json({ error: 'Only owners and admins can delete delivery zones' }, { status: 403 })
    }

    const supabase = await createServerSupabaseClient()

    const { error } = await supabase
      .from('business_delivery_zones')
      .delete()
      .eq('id', id)
      .eq('business_id', businessId)

    if (error) {
      logger.error('Delivery zone delete failed', { businessId, zoneId: id, error: error.message })
      return NextResponse.json({ error: 'Unable to delete delivery zone' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, message: 'Delivery zone deleted' })
  } catch (err) {
    logger.error('Delete delivery zone error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to delete delivery zone' }, { status: 500 })
  }
}
