import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { aiConversationUpdateSchema } from '@/lib/validation/schemas'
import { logger } from '@/lib/logger'

function getIds(request: Request) {
  const url = new URL(request.url)
  const businessId = url.searchParams.get('businessId')
  const conversationId = url.pathname.split('/').filter(Boolean).at(-1)
  return { businessId, conversationId }
}

export async function GET(request: Request) {
  try {
    const { businessId, conversationId } = getIds(request)

    if (!businessId || !conversationId) {
      return NextResponse.json({ error: 'businessId and conversationId are required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()

    const { data: conversation, error } = await supabase
      .from('ai_conversations')
      .select('id, business_id, customer_id, external_id, channel, status, title, created_at, updated_at')
      .eq('id', conversationId)
      .eq('business_id', businessId)
      .maybeSingle()

    if (error) {
      logger.error('AI conversation detail failed', { businessId, conversationId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch conversation' }, { status: 500 })
    }

    if (!conversation) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }

    const { data: messages, error: messagesError } = await supabase
      .from('ai_messages')
      .select('id, conversation_id, business_id, role, content, metadata, created_at')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true })
      .limit(200)

    if (messagesError) {
      logger.error('AI conversation messages failed', { businessId, conversationId, error: messagesError.message })
      return NextResponse.json({ error: 'Unable to fetch messages' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: { ...conversation, messages: messages ?? [] } })
  } catch (err) {
    logger.error('Get AI conversation error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch conversation' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  try {
    const { businessId, conversationId } = getIds(request)

    if (!businessId || !conversationId) {
      return NextResponse.json({ error: 'businessId and conversationId are required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const parsed = aiConversationUpdateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid conversation payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()

    const update: Record<string, unknown> = {}
    if (parsed.data.status !== undefined) update.status = parsed.data.status
    if (parsed.data.title !== undefined) update.title = parsed.data.title

    const { data: conversation, error } = await supabase
      .from('ai_conversations')
      .update(update)
      .eq('id', conversationId)
      .eq('business_id', businessId)
      .select('id, business_id, customer_id, external_id, channel, status, title, created_at, updated_at')
      .maybeSingle()

    if (error) {
      logger.error('AI conversation update failed', { businessId, conversationId, error: error.message })
      return NextResponse.json({ error: 'Unable to update conversation' }, { status: 500 })
    }

    if (!conversation) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }

    return NextResponse.json({ ok: true, message: 'Conversation updated', data: conversation })
  } catch (err) {
    logger.error('Update AI conversation error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update conversation' }, { status: 500 })
  }
}
