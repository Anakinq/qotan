import { NextResponse } from 'next/server'

import { createAdminSupabaseClient, createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessManagerAccess } from '@/lib/auth/route-protection'
import { disconnectChannelConnection } from '@/lib/channels/lifecycle'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'

/**
 * Manager-only: disconnect a connection. The lifecycle moves CONNECTED /
 * CONFIGURING / ERROR -> DISCONNECTING -> DISCONNECTED, clears connected_at and
 * resets health to 'unknown'. Idempotent for already-disconnected connections.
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

    const connection = await disconnectChannelConnection(supabase, admin, businessId, id, auth.userId)

    return NextResponse.json({ ok: true, message: 'Channel disconnected', data: connection })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Disconnect channel connection error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to disconnect channel' }, { status: 500 })
  }
}
