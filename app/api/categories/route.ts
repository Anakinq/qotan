import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { categoryCreateSchema } from '@/lib/validation/schemas'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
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

    const { data: categories, error } = await supabase
      .from('categories')
      .select('id, name, description, status, created_at, updated_at')
      .eq('business_id', businessId)
      .order('name', { ascending: true })

    if (error) {
      logger.error('Category list failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch categories' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: categories ?? [] })
  } catch (err) {
    logger.error('Get categories error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch categories' }, { status: 500 })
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
    const parsed = categoryCreateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid category payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()

    const { data: existing } = await supabase
      .from('categories')
      .select('id')
      .eq('business_id', businessId)
      .eq('name', parsed.data.name)
      .maybeSingle()

    if (existing) {
      return NextResponse.json({ error: 'A category with this name already exists' }, { status: 409 })
    }

    const { data: category, error } = await supabase
      .from('categories')
      .insert({
        business_id: businessId,
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        status: 'active',
      })
      .select('id, name, description, status')
      .single()

    if (error || !category) {
      logger.error('Category creation failed', { businessId, error: error?.message })
      return NextResponse.json({ error: 'Unable to create category' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'categories.created',
        tableName: 'categories',
        recordId: category.id,
        newData: { name: category.name },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Category created', data: category }, { status: 201 })
  } catch (err) {
    logger.error('Create category error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to create category' }, { status: 500 })
  }
}
