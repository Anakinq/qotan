import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, requireBusinessManagerAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { aiConversationUpdateSchema } from '@/lib/validation/schemas'
import { logger } from '@/lib/logger'
import { loadConversationDetail, updateConversationStatus, assignConversation, unassignConversation } from '@/lib/conversations/engine'
import { ConversationStateError, ConversationNotFoundError, ConversationAssignmentError } from '@/lib/conversations/errors'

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
    const detail = await loadConversationDetail(supabase, businessId, conversationId)

    if (!detail) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }

    return NextResponse.json({ ok: true, data: detail })
  } catch (err) {
    logger.error('Get conversation error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch conversation' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  try {
    const { businessId, conversationId } = getIds(request)

    if (!businessId || !conversationId) {
      return NextResponse.json({ error: 'businessId and conversationId are required' }, { status: 400 })
    }

    // Phase 14: Conversation status and assignment changes require manager access.
    // Staff can still view conversations (GET), but cannot alter lifecycle state.
    const auth = await requireBusinessManagerAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const parsed = aiConversationUpdateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid conversation payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()

    // Handle status transitions via conversation engine
    if (parsed.data.status !== undefined) {
      try {
        await updateConversationStatus(supabase, businessId, conversationId, parsed.data.status, auth.userId)
      } catch (err) {
        if (err instanceof ConversationStateError) {
          return NextResponse.json({ error: err.message }, { status: 409 })
        }
        if (err instanceof ConversationNotFoundError) {
          return NextResponse.json({ error: err.message }, { status: 404 })
        }
        throw err
      }
    }

    // Handle assignment via conversation engine
    if (parsed.data.assigned_to !== undefined) {
      try {
        if (parsed.data.assigned_to === null) {
          await unassignConversation(supabase, businessId, conversationId)
        } else {
          await assignConversation(supabase, businessId, conversationId, parsed.data.assigned_to)
        }
      } catch (err) {
        if (err instanceof ConversationAssignmentError) {
          return NextResponse.json({ error: err.message }, { status: 400 })
        }
        throw err
      }
    }

    // Handle title update directly
    if (parsed.data.title !== undefined) {
      const { error } = await supabase
        .from('ai_conversations')
        .update({ title: parsed.data.title })
        .eq('id', conversationId)
        .eq('business_id', businessId)

      if (error) {
        logger.error('Conversation title update failed', { conversationId, error: error.message })
        return NextResponse.json({ error: 'Unable to update conversation title' }, { status: 500 })
      }
    }

    // Return updated conversation
    const detail = await loadConversationDetail(supabase, businessId, conversationId)

    if (!detail) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }

    return NextResponse.json({ ok: true, message: 'Conversation updated', data: detail })
  } catch (err) {
    logger.error('Update conversation error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update conversation' }, { status: 500 })
  }
}
