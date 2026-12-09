import { NextResponse } from 'next/server'

import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { requireBusinessAccess, requireBusinessManagerAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { getCurrentPaidSubscription, scheduleSubscriptionCancellation, undoSubscriptionCancellation } from '@/lib/subscriptions/lifecycle'
import { logger } from '@/lib/logger'

export const dynamic = 'force-dynamic'

function businessIdFromRequest(request: Request): string | null {
  return new URL(request.url).searchParams.get('businessId')
}

function readBusinessId(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null
  const businessId = (body as { businessId?: unknown }).businessId
  return typeof businessId === 'string' && businessId.trim() ? businessId.trim() : null
}

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const businessId = businessIdFromRequest(request)
    if (!businessId) return NextResponse.json({ error: 'businessId is required' }, { status: 400 })

    const auth = await requireBusinessAccess(businessId)
    if (!isProtectedContext(auth)) return auth

    const subscription = await getCurrentPaidSubscription(createAdminSupabaseClient(), businessId)
    return NextResponse.json({ ok: true, data: { subscription } })
  } catch (error) {
    logger.error('Business subscription read error', { error: error instanceof Error ? error.message : 'Unknown' })
    return NextResponse.json({ error: 'Unable to load subscription' }, { status: 500 })
  }
}

async function updateCancellation(request: Request, cancelAtPeriodEnd: boolean): Promise<NextResponse> {
  try {
    const body = await request.json().catch(() => null)
    const businessId = readBusinessId(body)
    if (!businessId) return NextResponse.json({ error: 'businessId is required' }, { status: 400 })

    const auth = await requireBusinessManagerAccess(businessId)
    if (!isProtectedContext(auth)) return auth

    const admin = createAdminSupabaseClient()
    const result = cancelAtPeriodEnd
      ? await scheduleSubscriptionCancellation(admin, businessId)
      : await undoSubscriptionCancellation(admin, businessId)

    if (!result.ok) {
      return NextResponse.json({
        error: result.reason === 'no_active_paid_subscription'
          ? 'No current paid subscription can be changed'
          : 'Subscription changed while processing; refresh and try again',
      }, { status: 409 })
    }

    if (result.changed) {
      await writeAuditLog({
        userId: auth.userId,
        businessId,
        action: cancelAtPeriodEnd ? 'subscription.cancel_scheduled' : 'subscription.cancel_schedule_revoked',
        tableName: 'subscriptions',
        recordId: result.subscription.id,
        oldData: { cancel_at_period_end: !cancelAtPeriodEnd },
        newData: {
          cancel_at_period_end: cancelAtPeriodEnd,
          effective_at: result.subscription.currentPeriodEnd,
        },
      }, auditContextFromRequest(request))
    }

    return NextResponse.json({ ok: true, data: { subscription: result.subscription } })
  } catch (error) {
    logger.error('Business subscription update error', { error: error instanceof Error ? error.message : 'Unknown' })
    return NextResponse.json({ error: 'Unable to update subscription' }, { status: 500 })
  }
}

export function POST(request: Request): Promise<NextResponse> {
  return updateCancellation(request, true)
}

export function DELETE(request: Request): Promise<NextResponse> {
  return updateCancellation(request, false)
}
