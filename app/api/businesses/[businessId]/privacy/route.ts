import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessAccess } from '@/lib/auth/route-protection'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ businessId: string }>
}

function lifecycleError(error: { code?: string } | null, action: string) {
  if (error?.code === '42501') {
    return NextResponse.json({ error: 'Business owner access required' }, { status: 403 })
  }
  if (error?.code === 'P0001') {
    return NextResponse.json({ error: `Business cannot be ${action} in its current state` }, { status: 409 })
  }
  logger.error('Business privacy lifecycle RPC failed', { action, code: error?.code })
  return NextResponse.json({ error: `Unable to ${action} business` }, { status: 500 })
}

export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const { businessId } = await context.params
    const auth = await requireBusinessAccess(businessId)
    if (!isProtectedContext(auth)) return auth
    if (auth.role !== 'owner') {
      return NextResponse.json({ error: 'Only the business owner can delete this workspace' }, { status: 403 })
    }

    const supabase = await createServerSupabaseClient()
    const { data, error } = await supabase.rpc('soft_delete_business', { p_business_id: businessId })
    if (error) return lifecycleError(error, 'delete')

    return NextResponse.json({ ok: true, data: { businessId, deletedAt: data } })
  } catch (error) {
    logger.error('Business soft delete failed', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to delete business' }, { status: 500 })
  }
}
