import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { normalizeCoOccurrences } from '@/lib/sales/relationships'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ id: string }>
}

/**
 * GET /api/products/[id]/relationships — deterministic co-occurrence evidence
 * over order history. Member-readable (RLS enforced by the RPC).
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

    const { data, error } = await supabase.rpc('get_product_relationships', {
      p_business_id: businessId,
      p_product_id: id,
      p_limit: 10,
    })

    if (error) {
      logger.error('Product relationships RPC failed', { businessId, productId: id, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch product relationships' }, { status: 500 })
    }

    const rpcResult = (data ?? null) as { ok?: boolean; data?: unknown } | null
    if (!rpcResult || rpcResult.ok !== true) {
      return NextResponse.json({ ok: true, data: [] })
    }

    const relationships = normalizeCoOccurrences(rpcResult.data as Array<Record<string, unknown>>)

    return NextResponse.json({ ok: true, data: relationships })
  } catch (err) {
    logger.error('Get product relationships error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch product relationships' }, { status: 500 })
  }
}
