import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessAccess } from '@/lib/auth/route-protection'
import { getChannelConversation } from '@/lib/channels/inbox'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'

export async function GET(request: Request, { params }: { params: Promise<{ conversationId: string }> }) {
  try {
    const { conversationId } = await params
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()
    const data = await getChannelConversation(supabase, businessId, conversationId)

    if (!data) {
      return NextResponse.json({ error: 'Channel conversation not found.', code: 'CHANNEL_CONVERSATION_NOT_FOUND' }, { status: 404 })
    }

    return NextResponse.json({ ok: true, data })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Get channel conversation error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch conversation' }, { status: 500 })
  }
}
