import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import {
  AiDisabledError,
  AiNotConfiguredError,
  AiRateLimitedError,
  generateAgentResponse,
} from '@/lib/ai/service'
import { mapProviderErrorToUserMessage } from '@/lib/ai/normalize'
import { aiMessageSendSchema } from '@/lib/validation/schemas'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'

function getIds(request: Request) {
  const url = new URL(request.url)
  const businessId = url.searchParams.get('businessId')
  const pathParts = url.pathname.split('/').filter(Boolean)
  const conversationId = pathParts.at(-2)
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

    const conversation = await supabase
      .from('ai_conversations')
      .select('id')
      .eq('id', conversationId)
      .eq('business_id', businessId)
      .maybeSingle()

    if (conversation.error) {
      logger.error('AI messages ownership check failed', { businessId, conversationId, error: conversation.error.message })
      return NextResponse.json({ error: 'Unable to fetch messages' }, { status: 500 })
    }

    if (!conversation.data) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }

    const { data, error } = await supabase
      .from('ai_messages')
      .select('id, conversation_id, business_id, role, content, metadata, created_at')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true })
      .limit(200)

    if (error) {
      logger.error('AI messages list failed', { businessId, conversationId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch messages' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: data ?? [] })
  } catch (err) {
    logger.error('Get AI messages error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch messages' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  const startedAt = Date.now()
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
    const parsed = aiMessageSendSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid message payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const result = await generateAgentResponse({
      businessId,
      conversationId,
      message: parsed.data.content,
    })

    logger.info('AI chat message sent', {
      businessId,
      conversationId,
      userId: auth.userId,
      latencyMs: Date.now() - startedAt,
    })

    return NextResponse.json({
      ok: true,
      data: {
        conversationId: result.conversationId,
        userMessageId: result.userMessageId,
        assistantMessageId: result.assistantMessageId,
        message: result.response.text,
        model: result.response.model,
        latencyMs: result.response.latencyMs,
        sources: result.sources,
        queryType: result.queryType,
        action: result.action,
      },
    })
  } catch (err) {
    logger.error('Send AI message error', { error: err instanceof Error ? err.message : 'Unknown error' })

    if (err instanceof AiNotConfiguredError || err instanceof AiDisabledError || err instanceof AiRateLimitedError) {
      const response: Record<string, unknown> = { error: err.message }
      if (err instanceof AiRateLimitedError) {
        response.retryAfterSeconds = err.retryAfterSeconds
      }
      return NextResponse.json(response, { status: err.statusCode })
    }

    if (err instanceof AppError && err.code === 'AI_MESSAGE_WRITE_FAILED') {
      return NextResponse.json({ error: err.message }, { status: err.statusCode })
    }

    const safe = mapProviderErrorToUserMessage(err)
    return NextResponse.json({ error: safe.message }, { status: safe.status })
  }
}
