import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { deliveryZoneCreateSchema } from '@/lib/validation/schemas'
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

    const { data, error } = await supabase
      .from('business_delivery_zones')
      .select('*')
      .eq('business_id', businessId)
      .order('name', { ascending: true })

    if (error) {
      logger.error('Delivery zones list failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch delivery zones' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: data ?? [] })
  } catch (err) {
    logger.error('Get delivery zones error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch delivery zones' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const parsed = deliveryZoneCreateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid zone payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()

    const { data: zone, error } = await supabase
      .from('business_delivery_zones')
      .insert({
        business_id: businessId,
        name: parsed.data.name,
        fee: parsed.data.fee,
        free_delivery_threshold: parsed.data.freeDeliveryThreshold ?? null,
        estimated_minutes: parsed.data.estimatedMinutes ?? null,
        is_active: parsed.data.isActive ?? true,
      })
      .select('*')
      .single()

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: 'A zone with this name already exists' }, { status: 409 })
      }
      logger.error('Delivery zone creation failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to create delivery zone' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, message: 'Delivery zone created', data: zone }, { status: 201 })
  } catch (err) {
    logger.error('Create delivery zone error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to create delivery zone' }, { status: 500 })
  }
}
