import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { productCreateSchema, productListQuerySchema } from '@/lib/validation/schemas'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

function businessIdFrom(request: Request) {
  return new URL(request.url).searchParams.get('businessId')
}

export async function GET(request: Request) {
  try {
    const businessId = businessIdFrom(request)

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const query = productListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))

    if (!query.success) {
      return NextResponse.json({ error: 'Invalid query parameters', details: query.error.flatten() }, { status: 400 })
    }

    const { search, categoryId, status, availability, sort, page, pageSize } = query.data

    const supabase = await createServerSupabaseClient()

    const base = supabase
      .from('products')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', businessId)

    if (categoryId) base.eq('category_id', categoryId)
    if (status) base.eq('status', status)
    if (availability) base.eq('availability', availability)
    if (search) base.or(`name.ilike.%${search}%,sku.ilike.%${search}%`)

    const { count, error: countError } = await base

    if (countError) {
      logger.error('Product count failed', { businessId, error: countError.message })
      return NextResponse.json({ error: 'Unable to fetch products' }, { status: 500 })
    }

    let dataQuery = supabase
      .from('products')
      .select(
        'id, name, description, sku, price, currency, images, status, availability, category_id, created_at, updated_at, categories:category_id(name), inventory:product_id(quantity, low_stock_threshold)',
      )
      .eq('business_id', businessId)

    if (categoryId) dataQuery = dataQuery.eq('category_id', categoryId)
    if (status) dataQuery = dataQuery.eq('status', status)
    if (availability) dataQuery = dataQuery.eq('availability', availability)
    if (search) dataQuery = dataQuery.or(`name.ilike.%${search}%,sku.ilike.%${search}%`)

    switch (sort) {
      case 'oldest':
        dataQuery = dataQuery.order('created_at', { ascending: true })
        break
      case 'name':
        dataQuery = dataQuery.order('name', { ascending: true })
        break
      case 'price_asc':
        dataQuery = dataQuery.order('price', { ascending: true })
        break
      case 'price_desc':
        dataQuery = dataQuery.order('price', { ascending: false })
        break
      default:
        dataQuery = dataQuery.order('created_at', { ascending: false })
    }

    const offset = (page - 1) * pageSize
    const { data, error } = await dataQuery.range(offset, offset + pageSize - 1)

    if (error) {
      logger.error('Product list failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch products' }, { status: 500 })
    }

    const products = (data ?? []).map((product: any) => {
      const inventory = (product.inventory ?? null) as { quantity?: number; low_stock_threshold?: number } | null
      const quantity = inventory?.quantity ?? 0
      const threshold = inventory?.low_stock_threshold ?? 5
      return {
        ...product,
        category_name: product.categories?.name ?? null,
        inventory: inventory
          ? {
              quantity,
              low_stock_threshold: threshold,
              status: quantity === 0 ? 'out_of_stock' : quantity <= threshold ? 'low_stock' : 'in_stock',
            }
          : null,
      }
    })

    return NextResponse.json({
      ok: true,
      data: products,
      total: count ?? 0,
      page,
      pageSize,
    })
  } catch (err) {
    logger.error('Get products error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch products' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const businessId = businessIdFrom(request)

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const parsed = productCreateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid product payload', details: parsed.error.flatten() }, { status: 400 })
    }

    if (parsed.data.costPrice !== undefined && auth.role !== 'owner' && auth.role !== 'admin') {
      return NextResponse.json({ error: 'Manager access required' }, { status: 403 })
    }

    const supabase = await createServerSupabaseClient()

    if (parsed.data.categoryId) {
      const { data: category } = await supabase
        .from('categories')
        .select('id')
        .eq('id', parsed.data.categoryId)
        .eq('business_id', businessId)
        .maybeSingle()

      if (!category) {
        return NextResponse.json({ error: 'Category does not belong to this business' }, { status: 400 })
      }
    }

    const { data: product, error } = await supabase
      .from('products')
      .insert({
        business_id: businessId,
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        sku: parsed.data.sku ?? null,
        price: parsed.data.price,
        currency: parsed.data.currency,
        category_id: parsed.data.categoryId ?? null,
        images: parsed.data.images ?? [],
        availability: parsed.data.availability ?? 'available',
        status: 'active',
        cost_price: parsed.data.costPrice ?? null,
      })
      .select('id, name, sku, price, currency, status, availability, category_id')
      .single()

    if (error || !product) {
      if (error?.code === '23505') {
        return NextResponse.json({ error: 'A product with this SKU already exists' }, { status: 409 })
      }
      logger.error('Product creation failed', { businessId, error: error?.message })
      return NextResponse.json({ error: 'Unable to create product' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'products.created',
        tableName: 'products',
        recordId: product.id,
        newData: { name: product.name, sku: product.sku, price: product.price, cost_price: parsed.data.costPrice ?? null },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Product created', data: product }, { status: 201 })
  } catch (err) {
    logger.error('Create product error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to create product' }, { status: 500 })
  }
}
