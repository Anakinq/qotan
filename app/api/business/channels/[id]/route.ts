import { NextResponse } from 'next/server'

import { createAdminSupabaseClient, createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessManagerAccess } from '@/lib/auth/route-protection'
import { deleteChannelConnection, updateChannelConnection } from '@/lib/channels/connection'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { channelConnectionUpdateSchema } from '@/lib/validation/schemas'

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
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
    const parsed = channelConnectionUpdateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid channel payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()
    const admin = createAdminSupabaseClient()

    const connection = await updateChannelConnection(supabase, admin, businessId, id, parsed.data, auth.userId)

    return NextResponse.json({ ok: true, message: 'Channel updated', data: connection })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Update channel connection error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update channel' }, { status: 500 })
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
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

    await deleteChannelConnection(supabase, admin, businessId, id, auth.userId)

    return NextResponse.json({ ok: true, message: 'Channel deleted' })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Delete channel connection error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to delete channel' }, { status: 500 })
  }
}
