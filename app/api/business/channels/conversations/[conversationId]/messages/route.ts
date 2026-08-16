import { NextResponse } from 'next/server'

import { createAdminSupabaseClient, createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessManagerAccess } from '@/lib/auth/route-protection'
import { sendOperatorChannelMessage } from '@/lib/channels/inbox'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { channelOperatorSendSchema } from '@/lib/validation/schemas'

export async function POST(request: Request, { params }: { params: Promise<{ conversationId: string }> }) {
  try {
    const { conversationId } = await params
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessManagerAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const parsed = channelOperatorSendSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid message payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()
    const admin = createAdminSupabaseClient()

    const result = await sendOperatorChannelMessage(supabase, admin, businessId, conversationId, parsed.data, auth.userId)

    return NextResponse.json({ ok: true, data: result })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Send operator channel message error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to send message' }, { status: 500 })
  }
}
