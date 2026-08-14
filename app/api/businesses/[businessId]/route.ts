import { NextResponse } from 'next/server'

import { createAdminSupabaseClient, createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { updateBusinessSchema } from '@/lib/validation/schemas'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ businessId: string }>
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { businessId } = await context.params
    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()

    const { data: business, error } = await supabase
      .from('businesses')
      .select('id, name, slug, description, logo, status, owner_id, created_at, updated_at')
      .eq('id', businessId)
      .single()

    if (error || !business) {
      logger.warn('Business not found', { userId: auth.userId, businessId })
      return NextResponse.json({ error: 'Business not found' }, { status: 404 })
    }

    return NextResponse.json({
      ok: true,
      data: {
        ...business,
        role: auth.role,
      },
    })
  } catch (err) {
    logger.error('Get business error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch business' }, { status: 500 })
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { businessId } = await context.params
    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    if (auth.role !== 'owner') {
      logger.warn('Unauthorized update attempt', { userId: auth.userId, businessId, role: auth.role })
      return NextResponse.json({ error: 'Only owners can update business settings' }, { status: 403 })
    }

    const body = await request.json()
    const parsed = updateBusinessSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid business payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const admin = createAdminSupabaseClient()

    // Capture the current row for the audit trail before mutating.
    const { data: before, error: beforeError } = await admin
      .from('businesses')
      .select('id, name, slug, description, status')
      .eq('id', businessId)
      .single()

    if (beforeError || !before) {
      logger.warn('Business not found for update', { businessId })
      return NextResponse.json({ error: 'Business not found' }, { status: 404 })
    }

    const updates: Record<string, unknown> = {}
    if (parsed.data.name !== undefined) updates.name = parsed.data.name
    if (parsed.data.description !== undefined) updates.description = parsed.data.description

    if (parsed.data.slug !== undefined) {
      const { data: slugTaken } = await admin
        .from('businesses')
        .select('id')
        .eq('slug', parsed.data.slug)
        .neq('id', businessId)
        .maybeSingle()

      if (slugTaken) {
        return NextResponse.json({ error: 'Slug is already in use' }, { status: 409 })
      }

      updates.slug = parsed.data.slug
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()

    const { data, error } = await supabase
      .from('businesses')
      .update(updates)
      .eq('id', businessId)
      .select()
      .single()

    if (error || !data) {
      logger.error('Business update failed', { userId: auth.userId, businessId, error: error?.message })
      return NextResponse.json({ error: 'Unable to update business' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'business.updated',
        tableName: 'businesses',
        recordId: businessId,
        oldData: { name: before.name, slug: before.slug, description: before.description },
        newData: { name: data.name, slug: data.slug, description: data.description },
      },
      auditContextFromRequest(request),
    )

    logger.info('Business updated', { userId: auth.userId, businessId })

    return NextResponse.json({
      ok: true,
      message: 'Business updated successfully',
      data,
    })
  } catch (err) {
    logger.error('Update business error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update business' }, { status: 500 })
  }
}
