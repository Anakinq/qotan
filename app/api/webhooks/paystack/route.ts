import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { withCorrelation } from '@/lib/correlation'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { handlePaystackWebhook } from '@/lib/payments/webhook'
import { webhookRateLimiter } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

function errorResponse(error: unknown) {
  if (error instanceof AppError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
  }
  logger.error('Paystack webhook handling failed', { error: error instanceof Error ? error.message : 'Unknown error' })
  return NextResponse.json({ error: 'Unable to process webhook.' }, { status: 500 })
}

/**
 * Paystack transaction webhook. Thin by design: it reads the RAW body (the
 * signature covers the exact bytes), applies a coarse IP rate limit, creates the
 * service-role client and delegates verification + settlement to
 * `handlePaystackWebhook`. Never trusts a business id from the payload.
 */
export const POST = withCorrelation(async (request: Request) => {
  try {
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    const rateLimit = webhookRateLimiter.check(`paystack:${ip}`)
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded' },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } },
      )
    }

    const rawBody = await request.text()
    const signature = request.headers.get('x-paystack-signature')

    const admin = createAdminSupabaseClient()
    const result = await handlePaystackWebhook(admin, { rawBody, signature })
    return NextResponse.json(result.body, { status: result.status })
  } catch (error) {
    return errorResponse(error)
  }
})
