/**
 * Phase 13: Teach QOTAN — API Route.
 *
 * POST /api/ai/teach - Create a knowledge proposal from natural language
 * GET /api/ai/teach - List pending proposals for a business
 */

import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessManagerAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { logger } from '@/lib/logger'
import { createKnowledgeProposal, listPendingProposals } from '@/lib/teach'

export async function GET(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessManagerAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()
    const proposals = await listPendingProposals(supabase, businessId)

    return NextResponse.json({ ok: true, data: proposals })
  } catch (err) {
    logger.error('List teach proposals error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch proposals' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessManagerAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const { message, conversationId } = body

    if (!message || typeof message !== 'string') {
      return NextResponse.json({ error: 'message is required' }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()
    const admin = (await import('@/lib/auth/supabase-server')).createAdminSupabaseClient()

    const result = await createKnowledgeProposal(
      {
        supabase,
        admin,
        businessId,
        userId: auth.userId,
        conversationId: conversationId || null,
      },
      message,
    )

    if (!result.ok) {
      return NextResponse.json({ error: result.error, code: result.code }, { status: 400 })
    }

    return NextResponse.json({
      ok: true,
      data: {
        proposal: result.proposal,
        message: result.message,
      },
    }, { status: 201 })
  } catch (err) {
    logger.error('Create teach proposal error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to create proposal' }, { status: 500 })
  }
}
