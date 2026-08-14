import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { policyUpdateSchema } from '@/lib/validation/schemas'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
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
    const parsed = policyUpdateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid policy payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const input = parsed.data

    const supabase = await createServerSupabaseClient()

    const { data: existing, error: fetchError } = await supabase
      .from('business_policies')
      .select('*')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (fetchError || !existing) {
      return NextResponse.json({ error: 'Policy not found' }, { status: 404 })
    }

    const updates: Record<string, unknown> = {}
    if (input.type !== undefined) updates.type = input.type
    if (input.title !== undefined) updates.title = input.title
    if (input.content !== undefined) updates.content = input.content

    const nextActive = input.isActive !== undefined ? input.isActive : existing.is_active
    updates.is_active = nextActive

    if (nextActive) {
      const { error: deactivateError } = await supabase
        .from('business_policies')
        .update({ is_active: false })
        .eq('business_id', businessId)
        .eq('type', input.type ?? existing.type)
        .eq('is_active', true)
        .neq('id', id)

      if (deactivateError) {
        logger.error('Policy sibling deactivation failed', { businessId, error: deactivateError.message })
        return NextResponse.json({ error: 'Unable to update policy' }, { status: 500 })
      }
    }

    const { data: policy, error } = await supabase
      .from('business_policies')
      .update(updates)
      .eq('id', id)
      .eq('business_id', businessId)
      .select('*')
      .single()

    if (error || !policy) {
      logger.error('Policy update failed', { businessId, policyId: id, error: error?.message })
      return NextResponse.json({ error: 'Unable to update policy' }, { status: 500 })
    }

    if (input.isActive === false) {
      await writeAuditLog(
        {
          userId: auth.userId,
          businessId,
          action: 'knowledge.policies.deactivated',
          tableName: 'business_policies',
          recordId: policy.id,
          newData: { type: policy.type, title: policy.title, is_active: false },
        },
        auditContextFromRequest(request),
      )
    } else if (input.isActive === true) {
      await writeAuditLog(
        {
          userId: auth.userId,
          businessId,
          action: 'knowledge.policies.activated',
          tableName: 'business_policies',
          recordId: policy.id,
          newData: { type: policy.type, title: policy.title, is_active: true },
        },
        auditContextFromRequest(request),
      )
    }

    return NextResponse.json({ ok: true, message: 'Policy updated', data: policy })
  } catch (err) {
    logger.error('Update policy error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update policy' }, { status: 500 })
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
      return NextResponse.json({ error: 'Only owners and admins can delete policies' }, { status: 403 })
    }

    const supabase = await createServerSupabaseClient()

    const { data: before } = await supabase
      .from('business_policies')
      .select('id, type, title, is_active')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (!before) {
      return NextResponse.json({ error: 'Policy not found' }, { status: 404 })
    }

    const { error } = await supabase
      .from('business_policies')
      .delete()
      .eq('id', id)
      .eq('business_id', businessId)

    if (error) {
      logger.error('Policy delete failed', { businessId, policyId: id, error: error.message })
      return NextResponse.json({ error: 'Unable to delete policy' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'knowledge.policies.deleted',
        tableName: 'business_policies',
        recordId: id,
        oldData: { type: before.type, title: before.title, is_active: before.is_active },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Policy deleted' })
  } catch (err) {
    logger.error('Delete policy error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to delete policy' }, { status: 500 })
  }
}
