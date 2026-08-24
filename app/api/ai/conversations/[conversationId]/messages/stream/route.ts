import { NextResponse } from 'next/server'

import { createAdminSupabaseClient, createServerSupabaseClient, getCurrentUser } from '@/lib/auth/supabase-server'
import { getUserBusinessMembership } from '@/lib/auth/tenant'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { createAgentDeps, streamAgentTurn } from '@/lib/ai/service'
import { mapProviderErrorToUserMessage } from '@/lib/ai/normalize'
import { aiMessageSendSchema } from '@/lib/validation/schemas'
import { AppError } from '@/lib/errors'
import { logger, correlationStore, generateCorrelationId } from '@/lib/logger'
import { AiProviderError } from '@/lib/ai/types'
import { AiNotConfiguredError, AiDisabledError, AiRateLimitedError } from '@/lib/ai/service'

export const maxDuration = 30

function getIds(request: Request) {
  const url = new URL(request.url)
  const businessId = url.searchParams.get('businessId')
  const pathParts = url.pathname.split('/').filter(Boolean)
  // /api/ai/conversations/[id]/messages/stream → messages is before stream
  const streamIdx = pathParts.indexOf('stream')
  const conversationId = streamIdx > 0 ? pathParts[streamIdx - 2] : pathParts.at(-2)
  return { businessId, conversationId }
}

export async function POST(request: Request) {
  const startedAt = Date.now()
  const requestId = `qtn_api_${generateCorrelationId().slice(0, 8).toUpperCase()}`
  return correlationStore.run({ correlationId: requestId }, async () => {
    logger.info('AI_STREAM_API_RECEIVED', { requestId, stage: 'api_received' })
    const { businessId, conversationId } = getIds(request)

    if (!businessId || !conversationId) {
      return NextResponse.json({ error: 'businessId and conversationId are required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)
    if (!isProtectedContext(auth)) return auth

    let rawBody: unknown
    try {
      rawBody = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
    }
    const body = rawBody as { content?: unknown; uiContext?: unknown }
    const parsed = aiMessageSendSchema.safeParse({ content: body.content })
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid message payload', details: parsed.error.flatten() }, { status: 400 })
    }
    const rawUi = body.uiContext as Record<string, unknown> | null | undefined
    const uiContext = rawUi && typeof rawUi.section === 'string' ? { section: String(rawUi.section).toLowerCase(), entityType: typeof rawUi.entityType === 'string' ? rawUi.entityType as string : undefined, entityId: typeof rawUi.entityId === 'string' ? rawUi.entityId as string : undefined, view: typeof rawUi.view === 'string' ? String(rawUi.view) : undefined, action: typeof rawUi.action === 'string' ? String(rawUi.action) : undefined } as import('@/lib/qotan/ui-context').QotanUiContext : null

    // Auth for streaming path requires same checks as generateAgentResponse
    const user = await getCurrentUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const membership = await getUserBusinessMembership(user.id, businessId)
    if (!membership) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const supabase = await createServerSupabaseClient()
    const admin = createAdminSupabaseClient()

    const signal = (request as unknown as { signal?: AbortSignal }).signal

    // Create streaming generator
    const generator = streamAgentTurn(
      { supabase, admin, userId: user.id, deps: createAgentDeps(), rateLimitKey: `${user.id}:${businessId}` },
      { businessId, conversationId, message: parsed.data.content, uiContext },
      signal,
    )

    const encoder = new TextEncoder()

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let firstChunk = true
        try {
          for await (const chunk of generator) {
            if (signal?.aborted) {
              controller.enqueue(encoder.encode(`event: abort\ndata: ${JSON.stringify({ requestId })}\n\n`))
              break
            }
            // Send each chunk as SSE data
            const payload = JSON.stringify(chunk)
            controller.enqueue(encoder.encode(`data: ${payload}\n\n`))
            if (firstChunk && chunk.text) {
              logger.debug('AI_STREAM_FIRST_CHUNK', { requestId, elapsedMs: Date.now() - startedAt })
              firstChunk = false
            }
            if (chunk.done) break
          }
          controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({ requestId })}\n\n`))
          controller.close()
        } catch (err) {
          logger.error('AI stream error', { requestId, error: err instanceof Error ? err.message : 'Unknown' })
          if (err instanceof AiNotConfiguredError || err instanceof AiDisabledError || err instanceof AiRateLimitedError) {
            const data = JSON.stringify({ error: err.message, errorCode: err.code, status: err.statusCode, done: true, requestId })
            controller.enqueue(encoder.encode(`event: error\ndata: ${data}\n\n`))
          } else if (err instanceof AppError) {
            const data = JSON.stringify({ error: err.message, errorCode: err.code, status: err.statusCode, done: true, requestId })
            controller.enqueue(encoder.encode(`event: error\ndata: ${data}\n\n`))
          } else if (err instanceof AiProviderError) {
            const safe = mapProviderErrorToUserMessage(err)
            const data = JSON.stringify({ error: safe.message, errorCode: safe.code, status: safe.status, done: true, requestId })
            controller.enqueue(encoder.encode(`event: error\ndata: ${data}\n\n`))
          } else {
            const safe = mapProviderErrorToUserMessage(err)
            const data = JSON.stringify({ error: safe.message, errorCode: safe.code, status: safe.status, done: true, requestId })
            controller.enqueue(encoder.encode(`event: error\ndata: ${data}\n\n`))
          }
          try { controller.close() } catch { /* ignore */ }
        }
      },
      cancel() {
        // Client disconnected
        logger.info('AI stream cancelled by client', { requestId })
      },
    })

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'x-qotan-request-id': requestId,
        'X-Accel-Buffering': 'no',
      },
    })
  })
}
