import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, requireBusinessManagerAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { productVariantCreateSchema } from '@/lib/validation/schemas'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'
import { buildVariantCostView } from '@/lib/products/intelligence'
import { inventoryStatus } from '@/app/api/inventory/route'

interface RouteContext {
  params: Promise<{ id: string }>
}

interface VariantRow {
  id: string
  sku: string | null
  name: string | null
  price: number | null
  cost_price: number | null
  options: Record<string, string> | null
  status: string
  created_at: string
  updated_at: string
  inventory: { quantity: number; low_stock_threshold: number } | null
}

/**
 * GET /api/products/[id]/variants — variant list with per-variant stock and
 * derived cost/margin. Business-facing; cost_price is internal data and never
 * leaves this API surface for customer-facing contexts.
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
      .select('id, name, price, currency')
      .eq('id', id)
      .eq('business_id', businessId)
      .maybeSingle()

    if (!product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 })
    }

    const { data: variants, error } = await supabase
      .from('product_variants')
      .select('id, sku, name, price, cost_price, options, status, created_at, updated_at, inventory:variant_id(quantity, low_stock_threshold)')
      .eq('product_id', id)
      .eq('business_id', businessId)
      .order('created_at', { ascending: true })

    if (error) {
      logger.error('Variant list failed', { businessId, productId: id, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch variants' }, { status: 500 })
    }

    const parentPrice = Number(product.price ?? 0)
    const rows = (variants ?? []) as unknown as VariantRow[]

    const data = rows.map((variant) => {
      const inventory = variant.inventory ?? null
      const quantity = inventory?.quantity ?? 0
      const threshold = inventory?.low_stock_threshold ?? 5
      const costView = buildVariantCostView(
        {
          id: variant.id,
          sku: variant.sku,
          name: variant.name,
          price: variant.price,
          cost_price: variant.cost_price,
          options: variant.options,
          status: variant.status,
          quantity,
        },
        parentPrice,
      )
      return {
        ...variant,
        options: variant.options ?? {},
        inventory: { quantity, low_stock_threshold: threshold, status: inventoryStatus(quantity, threshold) },
        effectivePrice: costView.effectivePrice,
        margin: {
          grossMarginAmount: costView.margin.grossMarginAmount,
          grossMarginPct: costView.margin.grossMarginPct,
        },
      }
    })

    return NextResponse.json({ ok: true, data })
  } catch (err) {
    logger.error('Get variants error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch variants' }, { status: 500 })
  }
}

/**
 * POST /api/products/[id]/variants — create a variant. Manager-only; the
 * database guarantees SKU uniqueness across products and variants.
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
    const parsed = productVariantCreateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid variant payload', details: parsed.error.flatten() }, { status: 400 })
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

    const sku = parsed.data.sku?.trim() || null
    if (sku) {
      const { data: conflict } = await supabase
        .from('products')
        .select('id')
        .eq('business_id', businessId)
        .eq('sku', sku)
        .maybeSingle()
      if (conflict) {
        return NextResponse.json({ error: 'A product with this SKU already exists' }, { status: 409 })
      }
    }

    const { data: variant, error } = await supabase
      .from('product_variants')
      .insert({
        business_id: businessId,
        product_id: id,
        sku,
        name: parsed.data.name?.trim() || null,
        price: parsed.data.price ?? null,
        cost_price: parsed.data.costPrice ?? null,
        options: parsed.data.options ?? {},
        status: parsed.data.status ?? 'active',
      })
      .select('id, sku, name, price, cost_price, options, status, created_at, updated_at')
      .single()

    if (error || !variant) {
      if (error?.code === '23505') {
        return NextResponse.json({ error: 'A variant with this SKU already exists' }, { status: 409 })
      }
      logger.error('Variant creation failed', { businessId, productId: id, error: error?.message })
      return NextResponse.json({ error: 'Unable to create variant' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'products.variant_created',
        tableName: 'product_variants',
        recordId: variant.id,
        newData: { product_id: id, sku: variant.sku, name: variant.name, price: variant.price },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Variant created', data: variant }, { status: 201 })
  } catch (err) {
    logger.error('Create variant error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to create variant' }, { status: 500 })
  }
}
