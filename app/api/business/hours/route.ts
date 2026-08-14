import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { businessHoursCreateSchema } from '@/lib/validation/schemas'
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
      .from('business_hours')
      .select('*')
      .eq('business_id', businessId)
      .order('day_of_week', { ascending: true })
      .order('open_time', { ascending: true })

    if (error) {
      logger.error('Business hours list failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch business hours' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: data ?? [] })
  } catch (err) {
    logger.error('Get business hours error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch business hours' }, { status: 500 })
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
    const parsed = businessHoursCreateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid hours payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()

    const { data: hours, error } = await supabase
      .from('business_hours')
      .insert({
        business_id: businessId,
        day_of_week: parsed.data.dayOfWeek,
        open_time: parsed.data.openTime,
        close_time: parsed.data.closeTime,
        is_closed: parsed.data.isClosed ?? false,
        label: parsed.data.label ?? null,
      })
      .select('*')
      .single()

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: 'This opening period already exists' }, { status: 409 })
      }
      logger.error('Business hours creation failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to create business hours' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, message: 'Hours created', data: hours }, { status: 201 })
  } catch (err) {
    logger.error('Create business hours error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to create business hours' }, { status: 500 })
  }
}
