import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { normalizeCoOccurrences } from '@/lib/sales/relationships'
import { buildProductRecommendations, type Recommendation } from '@/lib/sales/recommendations'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ id: string }>
}

interface CatalogRow {
  id: string
  name: string
  price: number
  category_id: string | null
  status: string
  availability: string
}

interface VariantRow {
  id: string
  sku: string | null
  name: string | null
  price: number | null
  options: Record<string, string> | null
  status: string
}

/**
 * GET /api/products/[id]/recommendations — cross-sell, upsell and budget-
 * alternative evidence for a product, built from deterministic order history
 * and catalog data. Member-readable; no cost/margin data is returned.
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
      .select('id, name, price, currency, category_id, status, availability')
      .eq('id', id)
      .eq('business_id', businessId)
      .eq('status', 'active')
      .maybeSingle()

    if (!product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 })
    }

    const [catalogResult, variantsResult, relationshipsResult] = await Promise.all([
      supabase
        .from('products')
        .select('id, name, price, category_id, status, availability')
        .eq('business_id', businessId)
        .eq('status', 'active')
        .eq('availability', 'available'),
      supabase
        .from('product_variants')
        .select('id, sku, name, price, options, status')
        .eq('product_id', id)
        .eq('business_id', businessId),
      supabase.rpc('get_product_relationships', {
        p_business_id: businessId,
        p_product_id: id,
        p_limit: 10,
      }),
    ])

    const catalog = ((catalogResult.data ?? []) as unknown as CatalogRow[]).map((row) => ({
      id: row.id,
      name: row.name,
      price: Number(row.price ?? 0),
      categoryId: typeof row.category_id === 'string' ? row.category_id : null,
      status: row.status,
      availability: row.availability,
    }))

    const variants = ((variantsResult.data ?? []) as unknown as VariantRow[]).map((row) => ({
      id: row.id,
      name: row.name ?? '',
      price: row.price === null || row.price === undefined ? null : Number(row.price),
      options: row.options ?? {},
      status: row.status,
    }))

    const rpcResult = (relationshipsResult.data ?? null) as { ok?: boolean; data?: unknown } | null
    const rawCo = rpcResult && rpcResult.ok === true ? (rpcResult.data as Array<Record<string, unknown>>) : []
    const coOccurrences = normalizeCoOccurrences(rawCo)

    const currency = String(product.currency ?? 'NGN')
    const targetCandidate = {
      id: product.id,
      name: product.name,
      price: Number(product.price ?? 0),
      categoryId: typeof product.category_id === 'string' ? product.category_id : null,
      status: product.status,
      availability: product.availability,
    }

    const recommendations = buildProductRecommendations({
      target: targetCandidate,
      variants,
      catalog,
      coOccurrences,
      currency,
      limit: 8,
    })

    const safeRecommendations: Recommendation[] = recommendations.map((rec) => ({
      ...rec,
      evidence: { cooccurrences: rec.evidence.cooccurrences, timesPurchased: rec.evidence.timesPurchased },
    }))

    return NextResponse.json({ ok: true, data: safeRecommendations })
  } catch (err) {
    logger.error('Get product recommendations error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch product recommendations' }, { status: 500 })
  }
}
