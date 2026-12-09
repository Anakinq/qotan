import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessManagerAccess } from '@/lib/auth/route-protection'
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

    const requestOrigin = new URL(request.url).origin
    try {
      if (new URL(successUrl, requestOrigin).origin !== requestOrigin || new URL(cancelUrl, requestOrigin).origin !== requestOrigin) {
        return NextResponse.json({ error: 'Checkout return URLs must use this QOTAN site' }, { status: 400 })
      }
    } catch {
      return NextResponse.json({ error: 'Checkout return URLs are invalid' }, { status: 400 })
    }

    const auth = await requireBusinessManagerAccess(businessId)
    if (auth instanceof NextResponse) return auth

    const admin = createAdminSupabaseClient()

    const businessId_ = auth.businessId ?? businessId

    const { data: plan, error: planError } = await admin
      .from('plans')
      .select('id, code, name, price_ngn, billing_interval')
      .eq('code', planCode)
      .eq('is_public', true)
      .maybeSingle()

    if (planError || !plan) {
      return NextResponse.json({ error: 'Invalid or unavailable plan' }, { status: 400 })
    }
    if (!Number.isFinite(Number(plan.price_ngn)) || Number(plan.price_ngn) <= 0) {
      return NextResponse.json({ error: 'This plan does not require a Paystack checkout' }, { status: 400 })
    }

    // Get platform Paystack config
    const config = getPlatformPaystackConfig()
    if (!config) {
      return NextResponse.json({ error: 'Paystack credentials are not configured or do not match PAYSTACK_MODE' }, { status: 503 })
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

    if (!profile?.email) {
      return NextResponse.json({ error: 'Add an email address to the business owner profile before checkout' }, { status: 409 })
    }

    // Create checkout session
    const checkoutInput = {
      businessId: businessId_,
      planCode,
      planId: plan.id,
      amountNgn: Number(plan.price_ngn),
      billingInterval: plan.billing_interval,
      customerEmail: profile.email,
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
