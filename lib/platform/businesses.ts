/**
 * Platform business management (Phase 1.7).
 *
 * The single code path for suspending / reactivating a business from the
 * platform-owner console. Both the API route and the owner business detail page
 * go through here, so the status flip and its platform-audit entry can never
 * drift apart.
 *
 * No Next.js / supabase-server imports: the audit row is written through the
 * caller-supplied admin client (mirroring `bootstrap.ts`), which keeps this
 * module unit-testable against an in-memory fake.
 */

import { AppError, NotFoundError } from '@/lib/errors'
import { logger } from '@/lib/logger'

/**
 * The minimal Supabase surface this module needs. The real admin client and the
 * in-memory test fake both satisfy it structurally.
 */
export interface PlatformBusinessDb {
  from(table: string): any
}

export interface SuspensionActor {
  userId: string
  email: string
}

export type BusinessSuspensionStatus = 'suspended' | 'active'

export type BusinessSuspensionAction = 'BUSINESS_SUSPENDED' | 'BUSINESS_REACTIVATED'

export interface BusinessSuspensionResult {
  previousStatus: string
  status: BusinessSuspensionStatus
  action: BusinessSuspensionAction
}

function suspensionAction(status: BusinessSuspensionStatus): BusinessSuspensionAction {
  return status === 'suspended' ? 'BUSINESS_SUSPENDED' : 'BUSINESS_REACTIVATED'
}

/**
 * Toggle a business between `suspended` and `active`, recording a platform audit
 * entry. Throws `NotFoundError` when the business does not exist and `AppError`
 * on a database failure. Anyone may not call this — callers must already have
 * verified the actor is a `qotan_owner`.
 */
export async function toggleBusinessSuspension(
  admin: PlatformBusinessDb,
  businessId: string,
  actor: SuspensionActor,
): Promise<BusinessSuspensionResult> {
  const { data: business, error: readError } = await admin
    .from('businesses')
    .select('status')
    .eq('id', businessId)
    .maybeSingle()

  if (readError) {
    logger.error('Business suspension lookup failed', { businessId, error: readError.message })
    throw new AppError('Unable to load business', { statusCode: 500, code: 'BUSINESS_LOOKUP_FAILED' })
  }

  if (!business) {
    throw new NotFoundError('Business not found')
  }

  const previousStatus = String(business.status)
  const status: BusinessSuspensionStatus = previousStatus === 'suspended' ? 'active' : 'suspended'

  const { error: updateError } = await admin.from('businesses').update({ status }).eq('id', businessId)

  if (updateError) {
    logger.error('Business suspension update failed', { businessId, error: updateError.message })
    throw new AppError('Unable to update business status', { statusCode: 500, code: 'BUSINESS_UPDATE_FAILED' })
  }

  const action = suspensionAction(status)

  const { error: auditError } = await admin.from('platform_audit_logs').insert({
    actor_id: actor.userId,
    actor_email: actor.email,
    action,
    target_type: 'business',
    target_id: businessId,
    business_id: businessId,
    metadata: { from: previousStatus, to: status },
  })

  if (auditError) {
    // The status change already committed; never fail the request on an audit
    // hiccup (matches writePlatformAudit's best-effort logging).
    logger.error('Platform audit log failed', { action, businessId, error: auditError.message })
  }

  return { previousStatus, status, action }
}
