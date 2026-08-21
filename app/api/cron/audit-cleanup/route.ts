import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

import { withCorrelation } from '@/lib/correlation'
import { logger } from '@/lib/logger'
import { cleanupIntegrationAuditLogs } from '@/lib/audit-cleanup'

export const dynamic = 'force-dynamic'

function constantTimeEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const hashA = createHash('sha256').update(a).digest()
  const hashB = createHash('sha256').update(b).digest()
  return timingSafeEqual(hashA, hashB)
}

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
  const secret = process.env.CRON_AUDIT_CLEANUP_SECRET
  const provided = request.headers.get('x-qotan-cron-secret')

  if (!secret || !provided || !constantTimeEqual(provided, secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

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
