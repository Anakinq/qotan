import { NextResponse } from 'next/server'

import { createAdminSupabaseClient, createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessManagerAccess } from '@/lib/auth/route-protection'
import { verifyConnection } from '@/lib/channels/provisioning'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { channelVerifySchema } from '@/lib/validation/schemas'

/**
 * Manager-only: run a verify probe against the provider using the connection's
 * stored outbound credential, then transition the connection to 'connected'
 * (or 'error' with a safe reason). Never exposes the credential.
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

    const body = await request.json()
    const parsed = channelVerifySchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid verification payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()
    const admin = createAdminSupabaseClient()

    const result = await verifyConnection(supabase, admin, businessId, id, parsed.data, auth.userId)

    return NextResponse.json({
      ok: true,
      message: 'Connection verified',
      data: {
        status: result.status,
        provider: result.verification.provider,
        verifiedAccountId: result.verification.verifiedAccountId,
        label: result.verification.label,
        accountIdMatched: result.verification.accountIdMatched,
      },
    })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Verify channel connection error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to verify channel' }, { status: 500 })
  }
}
