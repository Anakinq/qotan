import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess } from '@/lib/auth/route-protection'
import { getPlatformPaystackConfig, createCheckoutSession } from '@/lib/payments/platform'
import { logger } from '@/lib/logger'

export const dynamic = 'force-dynamic'

/**
 * POST /api/platform/paystack/checkout
 * Creates a Paystack checkout session for subscription upgrade.
 * Protected by business membership (manager or owner).
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = await request.json()
    const { planCode, successUrl, cancelUrl, businessId } = body

    if (!planCode || !successUrl || !cancelUrl || !businessId) {
      return NextResponse.json({ error: 'Missing required fields: planCode, successUrl, cancelUrl, businessId' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)
    if (auth instanceof NextResponse) return auth

    const admin = createAdminSupabaseClient()

    const businessId_ = auth.businessId ?? businessId

    const { data: plan, error: planError } = await admin
      .from('plans')
      .select('id, code, name, price_ngn')
      .eq('code', planCode)
      .eq('is_public', true)
      .maybeSingle()

    if (planError || !plan) {
      return NextResponse.json({ error: 'Invalid or unavailable plan' }, { status: 400 })
    }

    // Get platform Paystack config
    const config = await getPlatformPaystackConfig(admin)
    if (!config) {
      return NextResponse.json({ error: 'Platform Paystack not configured' }, { status: 503 })
    }

    // Get business owner email
    const { data: business } = await admin
      .from('businesses')
      .select('owner_id, name')
      .eq('id', businessId_)
      .maybeSingle()

    if (!business) {
      return NextResponse.json({ error: 'Business not found' }, { status: 404 })
    }

    const { data: profile } = await admin
      .from('profiles')
      .select('email, full_name')
      .eq('id', business.owner_id)
      .maybeSingle()

    // Create checkout session
    const checkoutInput = {
      businessId: businessId_,
      planCode,
      customerEmail: profile?.email ?? 'unknown@example.com',
      successUrl,
      cancelUrl,
      metadata: {
        businessId: businessId_,
        businessName: business.name,
        planId: plan.id,
      },
    } satisfies import('@/lib/payments/platform').CheckoutSessionInput

    const result = await createCheckoutSession(admin, config, checkoutInput)

    return NextResponse.json({
      ok: true,
      data: {
        authorizationUrl: result.authorizationUrl,
        accessCode: result.accessCode,
        reference: result.reference,
      },
    })
  } catch (error) {
    logger.error('Platform Paystack checkout error', { error: error instanceof Error ? error.message : 'Unknown' })
    return NextResponse.json({ error: 'Failed to create checkout session' }, { status: 500 })
  }
}