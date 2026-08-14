import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { deliveryConfigSchema } from '@/lib/validation/schemas'
import { logger } from '@/lib/logger'

export async function GET(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()

    const [deliveryRes, zonesRes] = await Promise.all([
      supabase.from('business_delivery').select('*').eq('business_id', businessId).maybeSingle(),
      supabase
        .from('business_delivery_zones')
        .select('*')
        .eq('business_id', businessId)
        .order('name', { ascending: true }),
    ])

    if (deliveryRes.error || zonesRes.error) {
      logger.error('Business delivery fetch failed', { businessId, error: deliveryRes.error?.message })
      return NextResponse.json({ error: 'Unable to fetch delivery information' }, { status: 500 })
    }

    return NextResponse.json({
      ok: true,
      data: {
        delivery: deliveryRes.data ?? null,
        zones: zonesRes.data ?? [],
      },
    })
  } catch (err) {
    logger.error('Get delivery information error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch delivery information' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    if (auth.role !== 'owner' && auth.role !== 'admin') {
      return NextResponse.json({ error: 'Only owners and admins can manage delivery configuration' }, { status: 403 })
    }

    const body = await request.json()
    const parsed = deliveryConfigSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid delivery payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const input = parsed.data
    const updates: Record<string, unknown> = { business_id: businessId }
    if (input.deliveryAvailable !== undefined) updates.delivery_available = input.deliveryAvailable
    if (input.deliveryFee !== undefined) updates.delivery_fee = input.deliveryFee
    if (input.freeDeliveryThreshold !== undefined) updates.free_delivery_threshold = input.freeDeliveryThreshold
    if (input.estimatedMinutes !== undefined) updates.estimated_minutes = input.estimatedMinutes
    if (input.notes !== undefined) updates.notes = input.notes

    const supabase = await createServerSupabaseClient()

    const { data: delivery, error } = await supabase
      .from('business_delivery')
      .upsert(updates, { onConflict: 'business_id' })
      .select('*')
      .single()

    if (error || !delivery) {
      logger.error('Business delivery update failed', { businessId, error: error?.message })
      return NextResponse.json({ error: 'Unable to update delivery configuration' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, message: 'Delivery configuration updated', data: delivery })
  } catch (err) {
    logger.error('Update delivery information error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update delivery configuration' }, { status: 500 })
  }
}
