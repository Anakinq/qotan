/**
 * Phase 13: Teach QOTAN — API Route for Proposal Actions.
 *
 * PATCH /api/ai/teach/[proposalId] - Confirm or reject a proposal
 * GET /api/ai/teach/[proposalId] - Get a specific proposal
 */

import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessManagerAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { logger } from '@/lib/logger'
import { confirmKnowledgeProposal, rejectKnowledgeProposal, getProposal } from '@/lib/teach'

function getIds(request: Request) {
  const url = new URL(request.url)
  const businessId = url.searchParams.get('businessId')
  const pathParts = url.pathname.split('/').filter(Boolean)
  const proposalId = pathParts.at(-1)
  return { businessId, proposalId }
}

export async function GET(request: Request) {
  try {
    const { businessId, proposalId } = getIds(request)

    if (!businessId || !proposalId) {
      return NextResponse.json({ error: 'businessId and proposalId are required' }, { status: 400 })
    }

    const auth = await requireBusinessManagerAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()
    const proposal = await getProposal(supabase, businessId, proposalId)

    if (!proposal) {
      return NextResponse.json({ error: 'Proposal not found' }, { status: 404 })
    }

    return NextResponse.json({ ok: true, data: proposal })
  } catch (err) {
    logger.error('Get teach proposal error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch proposal' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  try {
    const { businessId, proposalId } = getIds(request)

    if (!businessId || !proposalId) {
      return NextResponse.json({ error: 'businessId and proposalId are required' }, { status: 400 })
    }

    const auth = await requireBusinessManagerAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const { action } = body

    if (action !== 'confirm' && action !== 'reject') {
      return NextResponse.json({ error: 'action must be "confirm" or "reject"' }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()
    const admin = createAdminSupabaseClient()

    const ctx = {
      supabase,
      admin,
      businessId,
      userId: auth.userId,
    }

    const result = action === 'confirm'
      ? await confirmKnowledgeProposal(ctx, proposalId)
      : await rejectKnowledgeProposal(ctx, proposalId)

    if (!result.ok) {
      return NextResponse.json({ error: result.error, code: result.code }, { status: 400 })
    }

    return NextResponse.json({
      ok: true,
      data: {
        proposal: result.proposal,
        message: result.message,
      },
    })
  } catch (err) {
    logger.error('Update teach proposal error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update proposal' }, { status: 500 })
  }
}
