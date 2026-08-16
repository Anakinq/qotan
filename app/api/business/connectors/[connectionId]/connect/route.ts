import { NextResponse } from 'next/server'

import { createAdminSupabaseClient, createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessManagerAccess } from '@/lib/auth/route-protection'
import { setConnectorConnectionStatus } from '@/lib/connectors'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'

/**
 * Manager-only: mark a connector connection as connected (server-driven
 * transition; managers never set status directly).
 */
export async function POST(request: Request, { params }: { params: Promise<{ connectionId: string }> }) {
  try {
    const { connectionId } = await params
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

    const connection = await setConnectorConnectionStatus(supabase, admin, businessId, connectionId, {
      status: 'connected',
    }, auth.userId)

    return NextResponse.json({ ok: true, message: 'Connector connection connected', data: connection })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Connect connector error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to connect connector' }, { status: 500 })
  }
}
