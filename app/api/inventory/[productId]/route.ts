import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { inventoryUpdateSchema } from '@/lib/validation/schemas'
import { rpcAdjustInventory, rpcSetInventoryThreshold, rpcErrorToHttp } from '@/lib/business/rpc'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'
import { inventoryStatus } from '@/app/api/inventory/route'

interface RouteContext {
  params: Promise<{ productId: string }>
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const { productId } = await context.params
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()

    const { data: inventory, error } = await supabase
      .from('inventory')
      .select('id, product_id, quantity, low_stock_threshold, updated_at, products:product_id(id, name, sku, price, currency, status, availability)')
      .eq('product_id', productId)
      .eq('business_id', businessId)
      .maybeSingle()

    if (error) {
      logger.error('Inventory fetch failed', { businessId, productId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch inventory' }, { status: 500 })
    }

    if (!inventory) {
      return NextResponse.json({ error: 'Inventory not found' }, { status: 404 })
    }

    const row = inventory as unknown as {
      id: string
      product_id: string
      quantity: number
      low_stock_threshold: number
      updated_at: string
      products: { id: string; name: string; sku: string | null; price: number; currency: string; status: string; availability: string } | null
    }

    return NextResponse.json({
      ok: true,
      data: {
        id: row.id,
        product_id: row.product_id,
        quantity: row.quantity,
        low_stock_threshold: row.low_stock_threshold,
        status: inventoryStatus(row.quantity, row.low_stock_threshold),
        updated_at: row.updated_at,
        product: row.products,
      },
    })
  } catch (err) {
    logger.error('Get inventory item error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch inventory' }, { status: 500 })
  }
}

/**
 * PATCH /api/inventory/[productId]
 * Body: { delta, movementType, reason }  — stock adjustment via RPC
 *   or  { lowStockThreshold }            — threshold change via RPC
 */
export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { productId } = await context.params
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const parsed = inventoryUpdateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid inventory payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()

    if (parsed.data.lowStockThreshold !== undefined) {
      const result = await rpcSetInventoryThreshold(supabase, {
        businessId,
        productId,
        threshold: parsed.data.lowStockThreshold,
      })

      if (!result.ok) {
        const http = rpcErrorToHttp(result)
        return NextResponse.json({ error: http.error }, { status: http.status })
      }

      await writeAuditLog(
        {
          userId: auth.userId,
          businessId,
          action: 'inventory.threshold_updated',
          tableName: 'inventory',
          recordId: productId,
          newData: { low_stock_threshold: parsed.data.lowStockThreshold },
        },
        auditContextFromRequest(request),
      )

      return NextResponse.json({ ok: true, message: 'Low-stock threshold updated', data: result })
    }

    if (parsed.data.delta === undefined || parsed.data.movementType === undefined) {
      return NextResponse.json({ error: 'Provide a delta with a movement type' }, { status: 400 })
    }

    const result = await rpcAdjustInventory(supabase, {
      businessId,
      productId,
      delta: parsed.data.delta,
      movementType: parsed.data.movementType,
      reason: parsed.data.reason ?? null,
    })

    if (!result.ok) {
      const http = rpcErrorToHttp(result)
      return NextResponse.json({ error: http.error, details: result }, { status: http.status })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'inventory.adjusted',
        tableName: 'inventory',
        recordId: productId,
        newData: {
          change: parsed.data.delta,
          type: parsed.data.movementType,
          quantity: result.quantity,
        } as Record<string, unknown>,
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Inventory updated', data: result })
  } catch (err) {
    logger.error('Adjust inventory error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to adjust inventory' }, { status: 500 })
  }
}
