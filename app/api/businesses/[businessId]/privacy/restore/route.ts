import { NextResponse } from 'next/server'

import { createAdminSupabaseClient, createServerSupabaseClient, getCurrentUser } from '@/lib/auth/supabase-server'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ businessId: string }>
}

export async function POST(_request: Request, context: RouteContext) {
  try {
    const { businessId } = await context.params
    const user = await getCurrentUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const admin = createAdminSupabaseClient()
    const { data: membership, error: membershipError } = await admin
      .from('business_members')
      .select('id')
      .eq('business_id', businessId)
      .eq('user_id', user.id)
      .eq('role', 'owner')
      .eq('status', 'active')
      .maybeSingle()

    if (membershipError) throw membershipError
    if (!membership) return NextResponse.json({ error: 'Business owner access required' }, { status: 403 })

    const { data: business, error: businessError } = await admin
      .from('businesses')
      .select('id, deleted_at')
      .eq('id', businessId)
      .maybeSingle()

    if (businessError) throw businessError
    if (!business) return NextResponse.json({ error: 'Business not found' }, { status: 404 })
    if (!business.deleted_at) {
      return NextResponse.json({ error: 'Business is not deleted' }, { status: 409 })
    }

    const supabase = await createServerSupabaseClient()
    const { data, error } = await supabase.rpc('restore_business', { p_business_id: businessId })
    if (error) {
      if (error.code === '42501') {
        return NextResponse.json({ error: 'Business owner access required' }, { status: 403 })
      }
      if (error.code === 'P0001') {
        return NextResponse.json({ error: 'Business cannot be restored in its current state' }, { status: 409 })
      }
      throw error
    }

    return NextResponse.json({ ok: true, data: { businessId, restoredAt: data } })
  } catch (error) {
    logger.error('Business restore failed', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to restore business' }, { status: 500 })
  }
}
