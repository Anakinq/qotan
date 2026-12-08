import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { getPlatformPaystackConfig, processPaystackWebhook, verifyPaystackWebhookRequest } from '@/lib/payments/platform'
import { logger } from '@/lib/logger'

export const dynamic = 'force-dynamic'

/**
 * POST /api/webhooks/paystack-platform
 * Handles Paystack webhook events for platform-level subscription billing.
 * Verifies Paystack's current webhook signing secret or legacy API-key signature.
 */
export const POST = async (request: Request): Promise<NextResponse> => {
  try {
    const rawBody = await request.text()
    const admin = createAdminSupabaseClient()

    // The platform key and optional separate signing secret stay server-side.
    const config = getPlatformPaystackConfig()
    if (!config) {
      return NextResponse.json({ error: 'Platform Paystack not configured' }, { status: 503 })
    }

    // Verify webhook signature
    if (!verifyPaystackWebhookRequest(rawBody, request.headers, config)) {
      logger.warn('Platform Paystack webhook signature verification failed')
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
    }

    const event = JSON.parse(rawBody)
    if (!event || typeof event.event !== 'string' || !event.data || typeof event.data !== 'object') {
      return NextResponse.json({ error: 'Invalid webhook event' }, { status: 400 })
    }

    // Process the webhook event
    const result = await processPaystackWebhook(admin, config, event)

    if (!result.ok) {
      logger.error('Platform Paystack webhook processing failed', { error: result.error })
      return NextResponse.json({ error: result.error }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch (error) {
    logger.error('Platform Paystack webhook error', { error: error instanceof Error ? error.message : 'Unknown' })
    return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 })
  }
}
