/**
 * Audit log retention — cleans up old rows from integration_audit_logs.
 *
 * Designed to be called by a periodic cron job. Deletes in bounded batches to
 * avoid massive single-operation deletes. The retention period is configurable
 * via the AUDIT_LOG_RETENTION_DAYS environment variable (default: 90 days).
 *
 * Safe to run repeatedly — idempotent by design.
 */

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { logger } from '@/lib/logger'

const DEFAULT_RETENTION_DAYS = 90
const BATCH_SIZE = 500

function envInt(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

/**
 * Delete old rows from integration_audit_logs in bounded batches.
 * Returns the total number of rows deleted.
 */
export async function cleanupIntegrationAuditLogs(): Promise<number> {
  const admin = createAdminSupabaseClient()
  const retentionDays = envInt('AUDIT_LOG_RETENTION_DAYS', DEFAULT_RETENTION_DAYS)
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000)

  let totalDeleted = 0

  for (;;) {
    const { data, error } = await admin
      .from('integration_audit_logs')
      .select('id')
      .lt('created_at', cutoff.toISOString())
      .limit(BATCH_SIZE)

    if (error) {
      logger.error('Audit log cleanup query failed', { error: error.message, retentionDays })
      break
    }

    if (!data || data.length === 0) break

    const ids = data.map((row: { id: string }) => row.id)

    const { error: deleteError } = await admin
      .from('integration_audit_logs')
      .delete()
      .in('id', ids)

    if (deleteError) {
      logger.error('Audit log cleanup delete failed', { error: deleteError.message, batchSize: ids.length })
      break
    }

    totalDeleted += ids.length

    if (ids.length < BATCH_SIZE) break
  }

  if (totalDeleted > 0) {
    logger.info('Audit log cleanup completed', { totalDeleted, retentionDays, cutoff: cutoff.toISOString() })
  }

  return totalDeleted
}
