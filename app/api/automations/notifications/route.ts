import { NextResponse } from 'next/server'

import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { logger } from '@/lib/logger'
import { getAutomationNotifications, markNotificationsRead, markAllNotificationsRead, countUnreadNotifications } from '@/lib/automation/notifications'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const businessId = searchParams.get('businessId')

  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const auth = await requireBusinessAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  try {
    const supabase = await createServerSupabaseClient()
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') ?? '50', 10)))
    const unreadOnly = searchParams.get('unreadOnly') === 'true'

    const [notifications, unreadCount] = await Promise.all([
      getAutomationNotifications(supabase, businessId, { limit, unreadOnly }),
      countUnreadNotifications(supabase, businessId),
    ])

    return NextResponse.json({
      ok: true,
      data: notifications,
      unreadCount,
    })
  } catch (error) {
    logger.error('Automation notifications list error', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  const { searchParams } = new URL(request.url)
  const businessId = searchParams.get('businessId')

  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const auth = await requireBusinessAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  try {
    const supabase = await createServerSupabaseClient()
    const body = await request.json()

    if (body.markAllRead) {
      await markAllNotificationsRead(supabase, businessId)
    } else if (Array.isArray(body.notificationIds) && body.notificationIds.length > 0) {
      await markNotificationsRead(supabase, businessId, body.notificationIds)
    } else {
      return NextResponse.json({ error: 'Provide notificationIds array or markAllRead: true' }, { status: 400 })
    }

    return NextResponse.json({ ok: true })
  } catch (error) {
    logger.error('Automation notifications update error', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}
