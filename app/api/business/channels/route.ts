import { NextResponse } from 'next/server'

import { createAdminSupabaseClient, createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessAccess, requireBusinessManagerAccess } from '@/lib/auth/route-protection'
import { createChannelConnection, listChannelConnections } from '@/lib/channels/connection'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { channelConnectionCreateSchema } from '@/lib/validation/schemas'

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
    const data = await listChannelConnections(supabase, businessId)

    return NextResponse.json({ ok: true, data })
  } catch (error) {
    logger.error('List channel connections error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch channels' }, { status: 500 })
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
    const parsed = channelConnectionCreateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid channel payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()
    const admin = createAdminSupabaseClient()

    const connection = await createChannelConnection(supabase, admin, businessId, parsed.data, auth.userId)

    return NextResponse.json({ ok: true, message: 'Channel created', data: connection }, { status: 201 })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Create channel connection error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to create channel' }, { status: 500 })
  }
}
