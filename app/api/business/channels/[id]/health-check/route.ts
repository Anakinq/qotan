import { NextResponse } from 'next/server'

import { createAdminSupabaseClient, createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessManagerAccess } from '@/lib/auth/route-protection'
import { runConnectionHealthCheck } from '@/lib/channels/health'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'

/**
 * Manager-only: run a health check on a connection. Re-proves the stored
 * outbound credential against the provider and records health_status + the
 * check timestamp. Never exposes the credential. An unverifiable channel or a
 * missing credential resolves to the explicit 'unknown' health.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessManagerAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()
    const admin = createAdminSupabaseClient()

    const result = await runConnectionHealthCheck(supabase, admin, businessId, id, auth.userId)

    return NextResponse.json({ ok: true, message: 'Health check complete', data: result })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Channel health check error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to run health check' }, { status: 500 })
  }
}
