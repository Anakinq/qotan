import { NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { requireQotanOwner } from '@/lib/platform/auth'
import { toggleBusinessSuspension } from '@/lib/platform/businesses'

/**
 * Owner-only: toggle a business between 'suspended' and 'active'. The status
 * flip and its platform-audit entry happen in one shared code path
 * (`toggleBusinessSuspension`); a non-owner is rejected here with 403 rather
 * than failing silently.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ businessId: string }> }) {
  const auth = await requireQotanOwner()
  if (auth instanceof NextResponse) return auth

  const { businessId } = await params

  try {
    const admin = createAdminSupabaseClient()
    const result = await toggleBusinessSuspension(admin, businessId, {
      userId: auth.userId,
      email: auth.email,
    })
    return NextResponse.json({ ok: true, status: result.status })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Business suspension error', {
      businessId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return NextResponse.json({ error: 'Unable to update business status' }, { status: 500 })
  }
}
