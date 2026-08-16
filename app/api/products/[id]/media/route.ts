import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, requireBusinessManagerAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { productMediaCreateSchema } from '@/lib/validation/schemas'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ id: string }>
}

/**
 * GET /api/products/[id]/media — product-level media references, ordered by
 * position. Only http(s) URL references are stored, never credentials.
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

    const { data: media, error } = await supabase
      .from('product_media')
      .select('id, url, media_type, alt_text, position, is_primary, created_at, updated_at')
      .eq('product_id', id)
      .eq('business_id', businessId)
      .is('variant_id', null)
      .order('position', { ascending: true })

    if (error) {
      logger.error('Media list failed', { businessId, productId: id, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch media' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: media ?? [] })
  } catch (err) {
    logger.error('Get media error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch media' }, { status: 500 })
  }
}

/**
 * POST /api/products/[id]/media — add a product-level media reference.
 * Manager-only.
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
    const parsed = productMediaCreateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid media payload', details: parsed.error.flatten() }, { status: 400 })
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

    const { data: media, error } = await supabase
      .from('product_media')
      .insert({
        business_id: businessId,
        product_id: id,
        url: parsed.data.url,
        media_type: parsed.data.mediaType,
        alt_text: parsed.data.altText ?? null,
        position: parsed.data.position ?? 0,
        is_primary: parsed.data.isPrimary ?? false,
      })
      .select('id, url, media_type, alt_text, position, is_primary, created_at, updated_at')
      .single()

    if (error || !media) {
      logger.error('Media creation failed', { businessId, productId: id, error: error?.message })
      return NextResponse.json({ error: 'Unable to create media' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'products.media_created',
        tableName: 'product_media',
        recordId: media.id,
        newData: { product_id: id, url: media.url, media_type: media.media_type },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Media created', data: media }, { status: 201 })
  } catch (err) {
    logger.error('Create media error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to create media' }, { status: 500 })
  }
}
