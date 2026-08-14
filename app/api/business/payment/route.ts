import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { paymentInfoSchema } from '@/lib/validation/schemas'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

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

    const supabase = await createServerSupabaseClient()

    const { data, error } = await supabase
      .from('business_payment_info')
      .select('*')
      .eq('business_id', businessId)
      .maybeSingle()

    if (error) {
      logger.error('Payment information fetch failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch payment information' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: data ?? null })
  } catch (err) {
    logger.error('Get payment information error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch payment information' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    if (auth.role !== 'owner' && auth.role !== 'admin') {
      return NextResponse.json({ error: 'Only owners and admins can manage payment information' }, { status: 403 })
    }

    const body = await request.json()
    const parsed = paymentInfoSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid payment information payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const input = parsed.data
    const updates: Record<string, unknown> = { business_id: businessId }
    if (input.acceptedMethods !== undefined) updates.accepted_methods = input.acceptedMethods
    if (input.bankName !== undefined) updates.bank_name = input.bankName
    if (input.accountName !== undefined) updates.account_name = input.accountName
    if (input.accountNumber !== undefined) updates.account_number = input.accountNumber
    if (input.paymentInstructions !== undefined) updates.payment_instructions = input.paymentInstructions

    const supabase = await createServerSupabaseClient()

    const { data: paymentInfo, error } = await supabase
      .from('business_payment_info')
      .upsert(updates, { onConflict: 'business_id' })
      .select('*')
      .single()

    if (error || !paymentInfo) {
      logger.error('Payment information update failed', { businessId, error: error?.message })
      return NextResponse.json({ error: 'Unable to update payment information' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'knowledge.payment_info.updated',
        tableName: 'business_payment_info',
        recordId: paymentInfo.id,
        newData: {
          accepted_methods: paymentInfo.accepted_methods,
          bank_name: paymentInfo.bank_name,
          account_name: paymentInfo.account_name,
        },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Payment information updated', data: paymentInfo })
  } catch (err) {
    logger.error('Update payment information error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update payment information' }, { status: 500 })
  }
}
