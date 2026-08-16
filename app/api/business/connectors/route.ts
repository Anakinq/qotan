import { NextResponse } from 'next/server'

import { createAdminSupabaseClient, createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessAccess, requireBusinessManagerAccess } from '@/lib/auth/route-protection'
import { createConnectorConnection, listConnectorConnections } from '@/lib/connectors'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { connectorConnectionCreateSchema } from '@/lib/validation/schemas'

export async function GET(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()
    const data = await listConnectorConnections(supabase, businessId)

    return NextResponse.json({ ok: true, data })
  } catch (error) {
    logger.error('List connector connections error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch connectors' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessManagerAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const parsed = connectorConnectionCreateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid connector payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()
    const admin = createAdminSupabaseClient()

    const connection = await createConnectorConnection(supabase, admin, businessId, parsed.data, auth.userId)

    return NextResponse.json({ ok: true, message: 'Connector connection created', data: connection }, { status: 201 })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Create connector connection error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to create connector connection' }, { status: 500 })
  }
}
