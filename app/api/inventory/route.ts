import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { inventoryListQuerySchema } from '@/lib/validation/schemas'
import { logger } from '@/lib/logger'

export interface InventoryRow {
  product_id: string
  quantity: number
  low_stock_threshold: number
  status: 'in_stock' | 'low_stock' | 'out_of_stock'
  product: {
    id: string
    name: string
    sku: string | null
    price: number
    currency: string
    status: string
    availability: string
    category_name: string | null
  }
}

export function inventoryStatus(quantity: number, threshold: number): InventoryRow['status'] {
  if (quantity === 0) return 'out_of_stock'
  if (quantity <= threshold) return 'low_stock'
  return 'in_stock'
}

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

    const query = inventoryListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))

    if (!query.success) {
      return NextResponse.json({ error: 'Invalid query parameters', details: query.error.flatten() }, { status: 400 })
    }

    const { search, status, sort, page, pageSize } = query.data

    const supabase = await createServerSupabaseClient()

    const base = supabase.from('inventory').select('id', { count: 'exact', head: true }).eq('business_id', businessId)
    const { count, error: countError } = await base

    if (countError) {
      logger.error('Inventory count failed', { businessId, error: countError.message })
      return NextResponse.json({ error: 'Unable to fetch inventory' }, { status: 500 })
    }

    let dataQuery = supabase
      .from('inventory')
      .select(
        'id, quantity, low_stock_threshold, updated_at, product_id, products:product_id(id, name, sku, price, currency, status, availability, categories:category_id(name))',
      )
      .eq('business_id', businessId)

    if (search) {
      dataQuery = dataQuery.or(`products.name.ilike.%${search}%,products.sku.ilike.%${search}%`)
    }

    switch (sort) {
      case 'quantity_asc':
        dataQuery = dataQuery.order('quantity', { ascending: true })
        break
      case 'quantity_desc':
        dataQuery = dataQuery.order('quantity', { ascending: false })
        break
      default:
        dataQuery = dataQuery.order('name', { ascending: true, foreignTable: 'products' })
    }

    const offset = (page - 1) * pageSize
    const { data, error } = await dataQuery.range(offset, offset + pageSize - 1)

    if (error) {
      logger.error('Inventory list failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch inventory' }, { status: 500 })
    }

    let rows: InventoryRow[] = (data ?? []).map((row: any) => ({
      product_id: row.product_id,
      quantity: row.quantity,
      low_stock_threshold: row.low_stock_threshold,
      status: inventoryStatus(row.quantity, row.low_stock_threshold),
      product: {
        id: row.products?.id ?? row.product_id,
        name: row.products?.name ?? 'Unknown product',
        sku: row.products?.sku ?? null,
        price: row.products?.price ?? 0,
        currency: row.products?.currency ?? 'NGN',
        status: row.products?.status ?? 'active',
        availability: row.products?.availability ?? 'unavailable',
        category_name: row.products?.categories?.name ?? null,
      },
    }))

    if (status) {
      if (status === 'unavailable') {
        rows = rows.filter((row) => row.product.availability !== 'available' || row.product.status !== 'active')
      } else {
        rows = rows.filter((row) => row.status === status)
      }
    }

    return NextResponse.json({ ok: true, data: rows, total: count ?? 0, page, pageSize })
  } catch (err) {
    logger.error('Get inventory error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch inventory' }, { status: 500 })
  }
}
