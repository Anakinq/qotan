import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { verifyConversationCustomer } from '@/lib/actions/identity'
import { aiConversationCreateSchema, aiConversationListQuerySchema } from '@/lib/validation/schemas'
import { logger } from '@/lib/logger'
import { createConversation } from '@/lib/conversations/engine'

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

    const { status, channel, assigned_to, unread, page, pageSize } = query.data

    const supabase = await createServerSupabaseClient()

    // Count query
    const base = supabase.from('ai_conversations').select('id', { count: 'exact', head: true }).eq('business_id', businessId)
    if (status) base.eq('status', status)
    if (channel) base.eq('channel', channel)
    if (assigned_to !== undefined) {
      if (assigned_to === null) {
        base.is('assigned_to', null)
      } else {
        base.eq('assigned_to', assigned_to)
      }
    }

    const { count, error: countError } = await base

    if (countError) {
      logger.error('Conversation count failed', { businessId, error: countError.message })
      return NextResponse.json({ error: 'Unable to fetch conversations' }, { status: 500 })
    }

    // Data query with assignment fields
    let dataQuery = supabase
      .from('ai_conversations')
      .select('id, business_id, customer_id, external_id, channel, status, title, assigned_to, assigned_at, read_at, created_at, updated_at')
      .eq('business_id', businessId)

    if (status) dataQuery = dataQuery.eq('status', status)
    if (channel) dataQuery = dataQuery.eq('channel', channel)
    if (assigned_to !== undefined) {
      if (assigned_to === null) {
        dataQuery = dataQuery.is('assigned_to', null)
      } else {
        dataQuery = dataQuery.eq('assigned_to', assigned_to)
      }
    }
    if (unread !== undefined) {
      if (unread) {
        dataQuery = dataQuery.is('read_at', null)
      } else {
        dataQuery = dataQuery.not('read_at', 'is', null)
      }
    }

    const offset = (page - 1) * pageSize
    const { data, error } = await dataQuery.order('updated_at', { ascending: false }).range(offset, offset + pageSize - 1)

    if (error) {
      logger.error('Conversation list failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch conversations' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: data ?? [], total: count ?? 0, page, pageSize })
  } catch (err) {
    logger.error('Get conversations error', { error: err instanceof Error ? err.message : 'Unknown error' })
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

    // Use conversation engine to create (emits conversation.created event)
    const conversationId = await createConversation(supabase, {
      businessId,
      channel: parsed.data.channel,
      customerId: verified.customerId,
      title: parsed.data.title ?? undefined,
      externalId: parsed.data.externalId ?? undefined,
    })

    // Fetch created conversation for response
    const { data: conversation, error } = await supabase
      .from('ai_conversations')
      .select('id, business_id, customer_id, external_id, channel, status, title, assigned_to, assigned_at, read_at, created_at, updated_at')
      .eq('id', conversationId)
      .single()

    if (error || !conversation) {
      logger.error('Conversation fetch after creation failed', { businessId, conversationId, error: error?.message })
      return NextResponse.json({ error: 'Unable to fetch created conversation' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, message: 'Conversation created', data: conversation }, { status: 201 })
  } catch (err) {
    logger.error('Create conversation error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to create conversation' }, { status: 500 })
  }
}
