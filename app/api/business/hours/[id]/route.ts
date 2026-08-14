import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { businessHoursUpdateSchema } from '@/lib/validation/schemas'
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
    const parsed = businessHoursUpdateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid hours payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const input = parsed.data
    const updates: Record<string, unknown> = {}
    if (input.dayOfWeek !== undefined) updates.day_of_week = input.dayOfWeek
    if (input.openTime !== undefined) updates.open_time = input.openTime
    if (input.closeTime !== undefined) updates.close_time = input.closeTime
    if (input.isClosed !== undefined) updates.is_closed = input.isClosed
    if (input.label !== undefined) updates.label = input.label

    const supabase = await createServerSupabaseClient()

    const { data: hours, error } = await supabase
      .from('business_hours')
      .update(updates)
      .eq('id', id)
      .eq('business_id', businessId)
      .select('*')
      .single()

    if (error || !hours) {
      if (error?.code === '23505') {
        return NextResponse.json({ error: 'This opening period already exists' }, { status: 409 })
      }
      logger.error('Business hours update failed', { businessId, hoursId: id, error: error?.message })
      return NextResponse.json({ error: 'Unable to update business hours' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, message: 'Hours updated', data: hours })
  } catch (err) {
    logger.error('Update business hours error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update business hours' }, { status: 500 })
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
      return NextResponse.json({ error: 'Only owners and admins can delete business hours' }, { status: 403 })
    }

    const supabase = await createServerSupabaseClient()

    const { error } = await supabase
      .from('business_hours')
      .delete()
      .eq('id', id)
      .eq('business_id', businessId)

    if (error) {
      logger.error('Business hours delete failed', { businessId, hoursId: id, error: error.message })
      return NextResponse.json({ error: 'Unable to delete business hours' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, message: 'Hours deleted' })
  } catch (err) {
    logger.error('Delete business hours error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to delete business hours' }, { status: 500 })
  }
}
