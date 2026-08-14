import { NextResponse } from 'next/server'

import { createServerSupabaseClient, createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { categoryUpdateSchema } from '@/lib/validation/schemas'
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
    const parsed = categoryUpdateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid category payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const admin = createAdminSupabaseClient()
    const supabase = await createServerSupabaseClient()

    const { data: before } = await admin
      .from('categories')
      .select('id, name, status')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (!before) {
      return NextResponse.json({ error: 'Category not found' }, { status: 404 })
    }

    if (parsed.data.name && parsed.data.name !== before.name) {
      const { data: existing } = await admin
        .from('categories')
        .select('id')
        .eq('business_id', businessId)
        .eq('name', parsed.data.name)
        .neq('id', id)
        .maybeSingle()

      if (existing) {
        return NextResponse.json({ error: 'A category with this name already exists' }, { status: 409 })
      }
    }

    const updates: Record<string, unknown> = {}
    if (parsed.data.name !== undefined) updates.name = parsed.data.name
    if (parsed.data.description !== undefined) updates.description = parsed.data.description
    if (parsed.data.status !== undefined) updates.status = parsed.data.status

    const { data: category, error } = await supabase
      .from('categories')
      .update(updates)
      .eq('id', id)
      .eq('business_id', businessId)
      .select('id, name, description, status')
      .single()

    if (error || !category) {
      logger.error('Category update failed', { businessId, categoryId: id, error: error?.message })
      return NextResponse.json({ error: 'Unable to update category' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'categories.updated',
        tableName: 'categories',
        recordId: id,
        oldData: { name: before.name, status: before.status },
        newData: { name: category.name, status: category.status },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Category updated', data: category })
  } catch (err) {
    logger.error('Update category error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update category' }, { status: 500 })
  }
}

/**
 * DELETE /api/categories/[id] — deactivates the category. Products keep their
 * category reference but the category stops appearing in active lists.
 */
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

    const admin = createAdminSupabaseClient()
    const supabase = await createServerSupabaseClient()

    const { data: before } = await admin
      .from('categories')
      .select('id, name, status')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (!before) {
      return NextResponse.json({ error: 'Category not found' }, { status: 404 })
    }

    const { data: category, error } = await supabase
      .from('categories')
      .update({ status: 'inactive' })
      .eq('id', id)
      .eq('business_id', businessId)
      .select('id, name, status')
      .single()

    if (error || !category) {
      logger.error('Category deactivation failed', { businessId, categoryId: id, error: error?.message })
      return NextResponse.json({ error: 'Unable to deactivate category' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'categories.deactivated',
        tableName: 'categories',
        recordId: id,
        oldData: { name: before.name, status: before.status },
        newData: { name: category.name, status: category.status },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Category deactivated', data: category })
  } catch (err) {
    logger.error('Deactivate category error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to deactivate category' }, { status: 500 })
  }
}
