import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { verifyConversationCustomer } from '@/lib/actions/identity'
import { aiConversationCreateSchema, aiConversationListQuerySchema } from '@/lib/validation/schemas'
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

    const query = aiConversationListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))

    if (!query.success) {
      return NextResponse.json({ error: 'Invalid query parameters', details: query.error.flatten() }, { status: 400 })
    }

    const { status, channel, page, pageSize } = query.data

    const supabase = await createServerSupabaseClient()

    const base = supabase.from('ai_conversations').select('id', { count: 'exact', head: true }).eq('business_id', businessId)
    if (status) base.eq('status', status)
    if (channel) base.eq('channel', channel)

    const { count, error: countError } = await base

    if (countError) {
      logger.error('AI conversation count failed', { businessId, error: countError.message })
      return NextResponse.json({ error: 'Unable to fetch conversations' }, { status: 500 })
    }

    let dataQuery = supabase
      .from('ai_conversations')
      .select('id, business_id, customer_id, external_id, channel, status, title, created_at, updated_at')
      .eq('business_id', businessId)

    if (status) dataQuery = dataQuery.eq('status', status)
    if (channel) dataQuery = dataQuery.eq('channel', channel)

    const offset = (page - 1) * pageSize
    const { data, error } = await dataQuery.order('updated_at', { ascending: false }).range(offset, offset + pageSize - 1)

    if (error) {
      logger.error('AI conversation list failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch conversations' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: data ?? [], total: count ?? 0, page, pageSize })
  } catch (err) {
    logger.error('Get AI conversations error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch conversations' }, { status: 500 })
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
    const parsed = aiConversationCreateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid conversation payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()

    const verified = await verifyConversationCustomer(supabase, businessId, parsed.data.customerId ?? null)

    if (!verified.ok) {
      return NextResponse.json({ error: 'Unknown customer for this business' }, { status: 400 })
    }

    const { data: conversation, error } = await supabase
      .from('ai_conversations')
      .insert({
        business_id: businessId,
        customer_id: verified.customerId,
        external_id: parsed.data.externalId ?? null,
        channel: parsed.data.channel,
        title: parsed.data.title ?? null,
      })
      .select('id, business_id, customer_id, external_id, channel, status, title, created_at, updated_at')
      .single()

    if (error || !conversation) {
      logger.error('AI conversation creation failed', { businessId, error: error?.message })
      return NextResponse.json({ error: 'Unable to create conversation' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, message: 'Conversation created', data: conversation }, { status: 201 })
  } catch (err) {
    logger.error('Create AI conversation error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to create conversation' }, { status: 500 })
  }
}
