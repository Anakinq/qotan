import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, requireBusinessManagerAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { paystackSettingsSchema } from '@/lib/validation/schemas'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'
import { clearPaystackSecret, isPaystackConfigured, writePaystackSecret, PaymentCredentialError } from '@/lib/payments'

export async function GET(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const admin = createAdminSupabaseClient()
    const configured = await isPaystackConfigured(admin, businessId)

    return NextResponse.json({ ok: true, data: { configured } })
  } catch (err) {
    logger.error('Paystack settings read error', { error: err instanceof Error ? err.message : 'Unknown' })
    return NextResponse.json({ error: 'Unable to load Paystack settings' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessManagerAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const parsed = paystackSettingsSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid Paystack settings', details: parsed.error.flatten() }, { status: 400 })
    }

    const admin = createAdminSupabaseClient()
    await writePaystackSecret(admin, businessId, parsed.data.secretKey)

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'payments.paystack.connected',
        tableName: 'businesses',
        recordId: businessId,
        newData: { provider: 'paystack', configured: true },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Paystack connected', data: { configured: true } })
  } catch (err) {
    if (err instanceof PaymentCredentialError) {
      return NextResponse.json({ error: err.message }, { status: 500 })
    }
    logger.error('Paystack settings update error', { error: err instanceof Error ? err.message : 'Unknown' })
    return NextResponse.json({ error: 'Unable to save Paystack settings' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessManagerAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const admin = createAdminSupabaseClient()
    await clearPaystackSecret(admin, businessId)

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'payments.paystack.removed',
        tableName: 'businesses',
        recordId: businessId,
        newData: { configured: false },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Paystack disconnected', data: { configured: false } })
  } catch (err) {
    if (err instanceof PaymentCredentialError) {
      return NextResponse.json({ error: err.message }, { status: 500 })
    }
    logger.error('Paystack settings delete error', { error: err instanceof Error ? err.message : 'Unknown' })
    return NextResponse.json({ error: 'Unable to remove Paystack settings' }, { status: 500 })
  }
}
