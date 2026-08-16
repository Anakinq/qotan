import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessManagerAccess } from '@/lib/auth/route-protection'
import { setConnectorConnectionCredentials } from '@/lib/connectors'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { connectorSecretWriteSchema } from '@/lib/validation/schemas'

/**
 * Manager-only: store a connector's credential envelope. Credential material
 * is written to Supabase Vault and bound to the connection; it is never
 * returned to the client, logged, or stored anywhere else.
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

    const body = await request.json()
    const parsed = connectorSecretWriteSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid credentials payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const admin = createAdminSupabaseClient()

    // Credential material is forwarded to Vault exactly as provided; nulls are
    // dropped so a cleared field simply isn't part of the new envelope.
    const credentials: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed.data)) {
      if (value !== undefined && value !== null) {
        credentials[key] = value
      }
    }

    await setConnectorConnectionCredentials(admin, businessId, connectionId, credentials, auth.userId)

    return NextResponse.json({ ok: true, message: 'Connector credentials stored' })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Store connector credentials error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to store connector credentials' }, { status: 500 })
  }
}
