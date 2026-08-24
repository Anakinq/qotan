import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { logger } from '@/lib/logger'

const VALID_STATES = new Set([
  'not_started',
  'activating',
  'command_center',
  'customers',
  'knowledge',
  'teach_qotan',
  'automations',
  'command_console',
  'first_ai_interaction',
  'complete',
  'skipped',
])

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ businessId: string }> },
) {
  const { businessId } = await params
  const auth = await requireBusinessAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  const supabase = await createServerSupabaseClient()
  const { data, error } = await supabase
    .from('businesses')
    .select('id, onboarding_state')
    .eq('id', businessId)
    .single()

  if (error) {
    const code = (error as { code?: string }).code
    if (code === '42703' || error.message?.includes('onboarding_state')) {
      // Column not yet migrated — degrade gracefully using created_at heuristic
      const fallback = await supabase.from('businesses').select('id, created_at').eq('id', businessId).single()
      if (fallback.data) {
        const createdAt = new Date((fallback.data as { created_at: string }).created_at).getTime()
        const ageMs = Date.now() - createdAt
        const heuristic = ageMs > 60 * 60 * 1000 ? 'complete' : 'not_started'
        return NextResponse.json({ ok: true, data: { onboarding_state: heuristic } })
      }
      return NextResponse.json({ ok: true, data: { onboarding_state: 'complete' } })
    }
    logger.error('Get onboarding state failed', { businessId, error: error.message })
    return NextResponse.json({ error: 'Unable to fetch onboarding state' }, { status: 500 })
  }

  return NextResponse.json({ ok: true, data: { onboarding_state: (data as { onboarding_state: string }).onboarding_state ?? 'not_started' } })
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ businessId: string }> },
) {
  const { businessId } = await params
  const auth = await requireBusinessAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  let body: { state?: string }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const state = typeof body.state === 'string' ? body.state.trim().toLowerCase() : ''
  if (!VALID_STATES.has(state)) {
    return NextResponse.json({ error: `Invalid onboarding state: ${state}` }, { status: 400 })
  }

  const supabase = await createServerSupabaseClient()
  const { data, error } = await supabase
    .from('businesses')
    .update({ onboarding_state: state } as Record<string, unknown>)
    .eq('id', businessId)
    .select('id, onboarding_state')
    .single()

  if (error) {
    const code = (error as { code?: string }).code
    if (code === '42703' || error.message?.includes('onboarding_state')) {
      // Column not yet migrated — accept locally (client falls back to localStorage)
      logger.warn('Onboarding column missing, using local fallback', { businessId, state })
      return NextResponse.json({ ok: true, data: { id: businessId, onboarding_state: state } })
    }
    logger.error('Update onboarding state failed', { businessId, error: error.message, state })
    return NextResponse.json({ error: 'Unable to update onboarding state' }, { status: 500 })
  }

  logger.info('Onboarding state updated', { businessId, userId: auth.userId, state })

  return NextResponse.json({ ok: true, data })
}
