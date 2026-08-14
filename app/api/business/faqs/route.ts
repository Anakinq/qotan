import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { faqCreateSchema, faqListQuerySchema } from '@/lib/validation/schemas'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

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

    const query = faqListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))

    if (!query.success) {
      return NextResponse.json({ error: 'Invalid query parameters', details: query.error.flatten() }, { status: 400 })
    }

    const { search, category, status, page, pageSize } = query.data

    const supabase = await createServerSupabaseClient()

    const base = supabase.from('business_faqs').select('id', { count: 'exact', head: true }).eq('business_id', businessId)
    if (status) base.eq('is_active', status === 'active')
    if (category) base.eq('category', category)
    if (search) base.or(`question.ilike.%${search}%,answer.ilike.%${search}%`)

    const { count, error: countError } = await base

    if (countError) {
      logger.error('FAQ count failed', { businessId, error: countError.message })
      return NextResponse.json({ error: 'Unable to fetch FAQs' }, { status: 500 })
    }

    let dataQuery = supabase
      .from('business_faqs')
      .select('*')
      .eq('business_id', businessId)

    if (status) dataQuery = dataQuery.eq('is_active', status === 'active')
    if (category) dataQuery = dataQuery.eq('category', category)
    if (search) dataQuery = dataQuery.or(`question.ilike.%${search}%,answer.ilike.%${search}%`)

    const offset = (page - 1) * pageSize
    const { data, error } = await dataQuery.order('position', { ascending: true }).order('created_at', { ascending: false }).range(offset, offset + pageSize - 1)

    if (error) {
      logger.error('FAQ list failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch FAQs' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: data ?? [], total: count ?? 0, page, pageSize })
  } catch (err) {
    logger.error('Get FAQs error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch FAQs' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const parsed = faqCreateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid FAQ payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()

    const { data: faq, error } = await supabase
      .from('business_faqs')
      .insert({
        business_id: businessId,
        question: parsed.data.question,
        answer: parsed.data.answer,
        category: parsed.data.category ?? null,
        position: parsed.data.position ?? 0,
        is_active: true,
      })
      .select('*')
      .single()

    if (error || !faq) {
      logger.error('FAQ creation failed', { businessId, error: error?.message })
      return NextResponse.json({ error: 'Unable to create FAQ' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'knowledge.faqs.created',
        tableName: 'business_faqs',
        recordId: faq.id,
        newData: { question: faq.question, category: faq.category },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'FAQ created', data: faq }, { status: 201 })
  } catch (err) {
    logger.error('Create FAQ error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to create FAQ' }, { status: 500 })
  }
}
