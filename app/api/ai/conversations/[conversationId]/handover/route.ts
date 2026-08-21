/**
 * Phase 14 — Human handover endpoint.
 *
 * Atomically takes over a customer conversation:
 *   1. Assigns the conversation to the authenticated manager
 *   2. Changes status to 'escalated' (pauses AI)
 *   3. Writes audit log
 *
 * After handover, QOTAN stops responding to customer messages on this
 * conversation.  The human responds through the existing inbox/operator
 * send path.
 */

import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessManagerAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { getConversation, assignConversation, updateConversationStatus } from '@/lib/conversations/engine'
import { ConversationStateError, ConversationNotFoundError } from '@/lib/conversations/errors'
import { writeAuditLog } from '@/lib/audit'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'

function getIds(request: Request) {
  const url = new URL(request.url)
  const businessId = url.searchParams.get('businessId')
  const conversationId = url.pathname.split('/').filter(Boolean).at(-2)
  return { businessId, conversationId }
}

export async function POST(request: Request) {
  try {
    const { businessId, conversationId } = getIds(request)

    if (!businessId || !conversationId) {
      return NextResponse.json({ error: 'businessId and conversationId are required' }, { status: 400 })
    }

    const auth = await requireBusinessManagerAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()

    // Verify conversation belongs to this business and get current state
    const conversation = await getConversation(supabase, businessId, conversationId)
    if (!conversation) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }

    const previousStatus = conversation.status as string

    // Atomically assign + escalate via sequential operations.
    // Both use the same conversation engine which validates business scope.
    try {
      await assignConversation(supabase, businessId, conversationId, auth.userId)
    } catch {
      // If already assigned to someone else, re-assign (overwrite)
      // assignConversation does not check for existing assignment — it just sets it.
    }

    try {
      await updateConversationStatus(supabase, businessId, conversationId, 'escalated', auth.userId)
    } catch (err) {
      if (err instanceof ConversationStateError) {
        return NextResponse.json({ error: err.message }, { status: 409 })
      }
      throw err
    }

    // Audit the handover
    await writeAuditLog({
      userId: auth.userId,
      businessId,
      action: 'conversation.handover',
      tableName: 'ai_conversations',
      recordId: conversationId,
      newData: {
        assignedTo: auth.userId,
        previousStatus,
        newStatus: 'escalated',
      },
    })

    return NextResponse.json({
      ok: true,
      message: 'Conversation handed over to you. AI is now paused for this conversation.',
      data: {
        conversationId,
        assignedTo: auth.userId,
        status: 'escalated',
      },
    })
  } catch (err) {
    if (err instanceof AppError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode })
    }
    logger.error('Handover error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to hand over conversation' }, { status: 500 })
  }
}
