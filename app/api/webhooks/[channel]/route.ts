import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { handleWebhookGet, handleWebhookPost } from '@/lib/channels/providers/ingress'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'

export const dynamic = 'force-dynamic'

function errorResponse(error: unknown) {
  if (error instanceof AppError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
  }
  logger.error('Webhook handling failed', { error: error instanceof Error ? error.message : 'Unknown error' })
  return NextResponse.json({ error: 'Unable to process webhook.' }, { status: 500 })
}

/**
 * Provider webhook endpoint. Thin by design: it resolves the business selector
 * from the URL, creates the service-role client and delegates everything else
 * to the shared ingress controller (verification, validation, normalization,
 * generic ingestion). Never trusts a business id from the payload body.
 */
export async function GET(request: Request, { params }: { params: Promise<{ channel: string }> }) {
  try {
    const { channel } = await params
    const businessId = new URL(request.url).searchParams.get('businessId')
    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }
    const admin = createAdminSupabaseClient()
    const result = await handleWebhookGet(admin, channel, businessId, request)
    if (result.raw !== undefined) {
      return new Response(result.raw, { status: result.status, headers: { 'content-type': 'text/plain' } })
    }
    return NextResponse.json(result.body, { status: result.status })
  } catch (error) {
    return errorResponse(error)
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ channel: string }> }) {
  try {
    const { channel } = await params
    const businessId = new URL(request.url).searchParams.get('businessId')
    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }
    const admin = createAdminSupabaseClient()
    const result = await handleWebhookPost(admin, channel, businessId, request)
    return NextResponse.json(result.body, { status: result.status })
  } catch (error) {
    return errorResponse(error)
  }
}
