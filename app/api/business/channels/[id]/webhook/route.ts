import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessManagerAccess } from '@/lib/auth/route-protection'
import { registerWebhook } from '@/lib/channels/provisioning'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { channelWebhookRegisterSchema } from '@/lib/validation/schemas'

/**
 * Manager-only: register the business+channel webhook with the provider.
 * Telegram is registered server-side (setWebhook, signed with the inbound
 * Vault secret). Meta channels return the exact dashboard configuration, since
 * app-scoped Meta webhooks require app credentials we deliberately never store.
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
    const parsed = channelWebhookRegisterSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid webhook payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const admin = createAdminSupabaseClient()

    const result = await registerWebhook(
      admin,
      businessId,
      id,
      parsed.data,
      auth.userId,
      process.env.NEXT_PUBLIC_APP_URL ?? null,
    )

    return NextResponse.json({ ok: true, message: 'Webhook registration processed', data: result })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Register channel webhook error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to register webhook' }, { status: 500 })
  }
}
