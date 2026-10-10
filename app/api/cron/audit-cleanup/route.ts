import { NextResponse } from 'next/server'

import { withCorrelation } from '@/lib/correlation'
import { logger } from '@/lib/logger'
import { cleanupIntegrationAuditLogs } from '@/lib/audit-cleanup'
import { requireCronSecret } from '@/lib/cron/auth'

export const dynamic = 'force-dynamic'

/**
 * Audit log retention cron endpoint.
 *
 * Deletes integration_audit_logs rows older than the configured retention
 * period (default 90 days).  Bounded batches avoid massive single-operation
 * deletes.  Safe to run repeatedly.
 *
 * Triggered by an external scheduler with the shared secret in the
 * `x-qotan-cron-secret` header.
 */
export const GET = withCorrelation(async (request: Request) => {
  const unauthorized = requireCronSecret(request, 'CRON_AUDIT_CLEANUP_SECRET')
  if (unauthorized) return unauthorized

  try {
    const deleted = await cleanupIntegrationAuditLogs()

    return NextResponse.json({
      ok: true,
      data: {
        deleted,
        at: new Date().toISOString(),
      },
    })
  } catch (error) {
    logger.error('Audit log cleanup cron failed', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Cleanup failed' }, { status: 500 })
  }
})
