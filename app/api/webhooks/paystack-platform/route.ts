import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { getPlatformPaystackConfig, processPaystackWebhook, verifyPaystackWebhookSignature } from '@/lib/payments/platform'
import { logger } from '@/lib/logger'

export const dynamic = 'force-dynamic'

/**
 * POST /api/webhooks/paystack-platform
 * Handles Paystack webhook events for platform-level subscription billing.
 * Verifies signature using platform webhook secret from Vault.
 */
export const POST = async (request: Request): Promise<NextResponse> => {
  try {
    const rawBody = await request.text()
    const signature = request.headers.get('x-paystack-signature')

    const admin = createAdminSupabaseClient()

    // Get platform Paystack config
    const config = await getPlatformPaystackConfig(admin)
    if (!config) {
      return NextResponse.json({ error: 'Platform Paystack not configured' }, { status: 503 })
    }

    // Verify webhook signature
    if (!signature || !verifyPaystackWebhookSignature(rawBody, signature, config.webhookSecret ?? '')) {
      logger.warn('Platform Paystack webhook signature verification failed')
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
    }

    const event = JSON.parse(rawBody)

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