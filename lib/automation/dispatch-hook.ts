/**
 * Phase 9 — Fire-and-forget automation event dispatch helper.
 *
 * Wraps dispatchTriggerEvent with fire-and-forget semantics:
 * failures are logged but never propagate to the caller.
 * This is the only function that should be called from business code paths.
 */

import { logger } from '@/lib/logger'
import { dispatchTriggerEvent, type DispatchContext } from './dispatch'

/**
 * Dispatch an automation trigger event. Failures are logged but never thrown.
 * The caller's transaction is never affected by automation processing.
 */
export function dispatchAutomationEvent(
  params: { supabase: any; businessId: string; triggerType: DispatchContext['triggerType']; entityId: string; entityType?: string; context: Record<string, unknown> },
): void {
  void dispatchTriggerEvent(params as DispatchContext).catch((error) => {
    logger.error('Automation dispatch failed', {
      businessId: params.businessId,
      triggerType: params.triggerType,
      entityId: params.entityId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
  })
}
