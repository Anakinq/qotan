/**
 * Phase 14 — Human handback endpoint.
 *
 * Returns control of a conversation from a human back to QOTAN:
 *   1. Verifies the conversation is currently escalated
 *   2. Clears assigned_to / assigned_at
 *   3. Changes status to 'open' (resumes AI)
 *   4. Writes audit log
 *
 * After handback, QOTAN resumes processing customer messages normally.
 */

import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessManagerAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { getConversation, unassignConversation, updateConversationStatus } from '@/lib/conversations/engine'
import { ConversationStateError, ConversationNotFoundError, ConversationAssignmentError } from '@/lib/conversations/errors'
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

    // Verify conversation belongs to this business and is currently escalated
    const conversation = await getConversation(supabase, businessId, conversationId)
    if (!conversation) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }

    if (conversation.status !== 'escalated') {
      return NextResponse.json(
        { error: `Cannot hand back a conversation with status '${conversation.status}'. Only escalated conversations can be handed back.` },
        { status: 409 },
      )
    }

    const previousAssignee = conversation.assigned_to as string | null

    // Unassign and change status to open
    try {
      await unassignConversation(supabase, businessId, conversationId)
    } catch (err) {
      if (err instanceof ConversationAssignmentError) {
        // Not assigned — just change status
      } else {
        throw err
      }
    }

    try {
      await updateConversationStatus(supabase, businessId, conversationId, 'open', auth.userId)
    } catch (err) {
      if (err instanceof ConversationStateError) {
        return NextResponse.json({ error: err.message }, { status: 409 })
      }
      throw err
    }

    // Audit the handback
    await writeAuditLog({
      userId: auth.userId,
      businessId,
      action: 'conversation.handback',
      tableName: 'ai_conversations',
      recordId: conversationId,
      newData: {
        previousAssignee,
        previousStatus: 'escalated',
        newStatus: 'open',
      },
    })

    return NextResponse.json({
      ok: true,
      message: 'Conversation returned to QOTAN. AI will resume processing customer messages.',
      data: {
        conversationId,
        assignedTo: null,
        status: 'open',
      },
    })
  } catch (err) {
    if (err instanceof AppError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode })
    }
    logger.error('Handback error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to hand back conversation' }, { status: 500 })
  }
}
