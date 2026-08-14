import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { logger } from '@/lib/logger'

export interface AuditLogEntry {
  userId: string | null
  businessId: string | null
  action: string
  tableName: string
  recordId?: string | null
  oldData?: Record<string, unknown> | null
  newData?: Record<string, unknown> | null
}

export interface AuditRequestContext {
  ipAddress?: string | null
  userAgent?: string | null
}

export function auditContextFromRequest(request?: Request): AuditRequestContext {
  if (!request) {
    return {}
  }

  return {
    ipAddress: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
    userAgent: request.headers.get('user-agent'),
  }
}

/**
 * Write a row to audit_logs. Failures are logged but never break the primary
 * operation, so an audit outage cannot take down a business-critical write.
 */
export async function writeAuditLog(entry: AuditLogEntry, context: AuditRequestContext = {}) {
  const supabase = createAdminSupabaseClient()

  const { error } = await supabase.from('audit_logs').insert({
    user_id: entry.userId,
    business_id: entry.businessId,
    action: entry.action,
    table_name: entry.tableName,
    record_id: entry.recordId ?? null,
    old_data: entry.oldData ?? null,
    new_data: entry.newData ?? null,
    ip_address: context.ipAddress ?? null,
    user_agent: context.userAgent ?? null,
  })

  if (error) {
    logger.error('Audit log write failed', { error: error.message, action: entry.action, businessId: entry.businessId })
  }
}
