import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessManagerAccess } from '@/lib/auth/route-protection'
import { setConnectionSecrets } from '@/lib/channels/provisioning'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { channelSecretsWriteSchema } from '@/lib/validation/schemas'

/**
 * Manager-only: store inbound (webhook-verification) and/or outbound
 * (provider credential) secrets for a connection. Secret material is written
 * to Supabase Vault and bound to the connection; it is never returned to the
 * client, logged, or stored anywhere else.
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
    const parsed = channelSecretsWriteSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid secrets payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const admin = createAdminSupabaseClient()

    const result = await setConnectionSecrets(admin, businessId, id, parsed.data, auth.userId)

    return NextResponse.json({
      ok: true,
      message: 'Channel secrets stored',
      data: result,
    })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Store channel secrets error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to store channel secrets' }, { status: 500 })
  }
}
