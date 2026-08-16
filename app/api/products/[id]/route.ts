import { NextResponse } from 'next/server'

import { createServerSupabaseClient, createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { productUpdateSchema } from '@/lib/validation/schemas'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ id: string }>
}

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

    const { data: product, error } = await supabase
      .from('products')
      .select(
        'id, name, description, sku, price, currency, images, status, availability, category_id, created_at, updated_at, categories:category_id(name), inventory:product_id(quantity, low_stock_threshold)',
      )
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (error || !product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 })
    }

    const row = product as unknown as {
      id: string
      name: string
      description: string | null
      sku: string | null
      price: number
      currency: string
      images: string[]
      status: string
      availability: string
      category_id: string | null
      created_at: string
      updated_at: string
      categories: { name: string } | null
      inventory: { quantity: number; low_stock_threshold: number } | null
    }

    const quantity = row.inventory?.quantity ?? 0
    const threshold = row.inventory?.low_stock_threshold ?? 5

    return NextResponse.json({
      ok: true,
      data: {
        ...row,
        category_name: row.categories?.name ?? null,
        inventory: row.inventory
          ? {
              quantity,
              low_stock_threshold: threshold,
              status: quantity === 0 ? 'out_of_stock' : quantity <= threshold ? 'low_stock' : 'in_stock',
            }
          : null,
      },
    })
  } catch (err) {
    logger.error('Get product error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch product' }, { status: 500 })
  }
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
    const parsed = productUpdateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid product payload', details: parsed.error.flatten() }, { status: 400 })
    }

    if (parsed.data.costPrice !== undefined && auth.role !== 'owner' && auth.role !== 'admin') {
      return NextResponse.json({ error: 'Manager access required' }, { status: 403 })
    }

    const admin = createAdminSupabaseClient()
    const supabase = await createServerSupabaseClient()

    const { data: before } = await admin
      .from('products')
      .select('id, name, sku, price, status, availability, category_id')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (!before) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 })
    }

    if (parsed.data.categoryId !== undefined && parsed.data.categoryId !== null) {
      const { data: category } = await admin
        .from('categories')
        .select('id')
        .eq('id', parsed.data.categoryId)
        .eq('business_id', businessId)
        .maybeSingle()

      if (!category) {
        return NextResponse.json({ error: 'Category does not belong to this business' }, { status: 400 })
      }
    }

    const updates: Record<string, unknown> = {}
    if (parsed.data.name !== undefined) updates.name = parsed.data.name
    if (parsed.data.description !== undefined) updates.description = parsed.data.description
    if (parsed.data.sku !== undefined) updates.sku = parsed.data.sku
    if (parsed.data.price !== undefined) updates.price = parsed.data.price
    if (parsed.data.currency !== undefined) updates.currency = parsed.data.currency
    if (parsed.data.categoryId !== undefined) updates.category_id = parsed.data.categoryId
    if (parsed.data.images !== undefined) updates.images = parsed.data.images
    if (parsed.data.status !== undefined) updates.status = parsed.data.status
    if (parsed.data.availability !== undefined) updates.availability = parsed.data.availability
    if (parsed.data.costPrice !== undefined) updates.cost_price = parsed.data.costPrice

    const { data: product, error } = await supabase
      .from('products')
      .update(updates)
      .eq('id', id)
      .eq('business_id', businessId)
      .select('id, name, sku, price, currency, status, availability, category_id')
      .single()

    if (error || !product) {
      if (error?.code === '23505') {
        return NextResponse.json({ error: 'A product with this SKU already exists' }, { status: 409 })
      }
      logger.error('Product update failed', { businessId, productId: id, error: error?.message })
      return NextResponse.json({ error: 'Unable to update product' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'products.updated',
        tableName: 'products',
        recordId: id,
        oldData: { name: before.name, sku: before.sku, price: before.price, status: before.status },
        newData: {
          name: product.name,
          sku: product.sku,
          price: product.price,
          status: product.status,
          cost_price: parsed.data.costPrice ?? undefined,
        },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Product updated', data: product })
  } catch (err) {
    logger.error('Update product error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update product' }, { status: 500 })
  }
}

/**
 * DELETE /api/products/[id] — archives the product rather than destroying it,
 * so historical order items and inventory movements stay intact.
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
      .from('products')
      .select('id, name, sku, status')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (!before) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 })
    }

    const { data: product, error } = await supabase
      .from('products')
      .update({ status: 'archived', availability: 'unavailable' })
      .eq('id', id)
      .eq('business_id', businessId)
      .select('id, name, status')
      .single()

    if (error || !product) {
      logger.error('Product archive failed', { businessId, productId: id, error: error?.message })
      return NextResponse.json({ error: 'Unable to archive product' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'products.archived',
        tableName: 'products',
        recordId: id,
        oldData: { name: before.name, sku: before.sku, status: before.status },
        newData: { name: product.name, status: product.status },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Product archived', data: product })
  } catch (err) {
    logger.error('Archive product error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to archive product' }, { status: 500 })
  }
}
