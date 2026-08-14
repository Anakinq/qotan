import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ productId: string }>
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const { productId } = await context.params
    const businessId = new URL(request.url).searchParams.get('businessId')
    const limit = Math.min(Number(new URL(request.url).searchParams.get('limit') ?? 50) || 50, 200)

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()

    const { data: movements, error } = await supabase
      .from('inventory_movements')
      .select('id, previous_quantity, new_quantity, change, type, reason, reference_id, created_at')
      .eq('product_id', productId)
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })
      .limit(limit)

    if (error) {
      logger.error('Inventory movements fetch failed', { businessId, productId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch movements' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: movements ?? [] })
  } catch (err) {
    logger.error('Get inventory movements error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch movements' }, { status: 500 })
  }
}
