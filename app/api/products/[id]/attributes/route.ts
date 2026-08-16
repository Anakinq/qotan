import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, requireBusinessManagerAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { productAttributeCreateSchema } from '@/lib/validation/schemas'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ id: string }>
}

/**
 * GET /api/products/[id]/attributes — product-level key/value attributes.
 */
export async function GET(request: Request, context: RouteContext) {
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

    const supabase = await createServerSupabaseClient()

    const { data: product } = await supabase
      .from('products')
      .select('id')
      .eq('id', id)
      .eq('business_id', businessId)
      .maybeSingle()

    if (!product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 })
    }

    const { data: attributes, error } = await supabase
      .from('product_attributes')
      .select('id, name, value, created_at, updated_at')
      .eq('product_id', id)
      .eq('business_id', businessId)
      .is('variant_id', null)
      .order('name', { ascending: true })

    if (error) {
      logger.error('Attribute list failed', { businessId, productId: id, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch attributes' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: attributes ?? [] })
  } catch (err) {
    logger.error('Get attributes error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch attributes' }, { status: 500 })
  }
}

/**
 * POST /api/products/[id]/attributes — add a product-level attribute.
 * Manager-only. One attribute per (product, name).
 */
export async function POST(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessManagerAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const parsed = productAttributeCreateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid attribute payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()

    const { data: product } = await supabase
      .from('products')
      .select('id')
      .eq('id', id)
      .eq('business_id', businessId)
      .maybeSingle()

    if (!product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 })
    }

    const { data: attribute, error } = await supabase
      .from('product_attributes')
      .insert({
        business_id: businessId,
        product_id: id,
        name: parsed.data.name,
        value: parsed.data.value,
      })
      .select('id, name, value, created_at, updated_at')
      .single()

    if (error || !attribute) {
      if (error?.code === '23505') {
        return NextResponse.json({ error: 'An attribute with this name already exists' }, { status: 409 })
      }
      logger.error('Attribute creation failed', { businessId, productId: id, error: error?.message })
      return NextResponse.json({ error: 'Unable to create attribute' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'products.attribute_created',
        tableName: 'product_attributes',
        recordId: attribute.id,
        newData: { product_id: id, name: attribute.name, value: attribute.value },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Attribute created', data: attribute }, { status: 201 })
  } catch (err) {
    logger.error('Create attribute error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to create attribute' }, { status: 500 })
  }
}
