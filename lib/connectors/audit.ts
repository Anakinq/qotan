/**
 * Connector audit logging (Phase 5).
 *
 * Important connector events land in integration_audit_logs (business-scoped,
 * member-readable, service-role written) — mirroring channel audit logging.
 * We store structured action names and small metadata only: never raw provider
 * payloads, never external refs, never credentials.
 */

import { logger } from '@/lib/logger'

import type { ConnectorDb, ConnectorType } from './types'

export const CONNECTOR_AUDIT_EVENTS = {
  definitionRegistered: 'connector.definition_registered',
  connectionCreated: 'connector.connection_created',
  connectionUpdated: 'connector.connection_updated',
  connectionEnabled: 'connector.connection_enabled',
  connectionDisabled: 'connector.connection_disabled',
  connectionDeleted: 'connector.connection_deleted',
  connectionConnected: 'connector.connection_connected',
  connectionDisconnected: 'connector.connection_disconnected',
  connectionError: 'connector.connection_error',
  secretSet: 'connector.secret_set',
  secretUpdated: 'connector.secret_updated',
  syncStarted: 'connector.sync_started',
  syncPreviewed: 'connector.sync_previewed',
  syncCompleted: 'connector.sync_completed',
  syncFailed: 'connector.sync_failed',
  syncCancelled: 'connector.sync_cancelled',
  syncRejected: 'connector.sync_rejected',
  syncSkipped: 'connector.sync_skipped',
  syncRecordsAccepted: 'connector.sync_records_accepted',
  syncRecordsReview: 'connector.sync_records_review',
} as const

export type ConnectorAuditEvent = (typeof CONNECTOR_AUDIT_EVENTS)[keyof typeof CONNECTOR_AUDIT_EVENTS]

export interface ConnectorAuditInput {
  businessId: string
  connectorType: ConnectorType
  action: ConnectorAuditEvent
  actor?: string | null
  metadata?: Record<string, unknown>
}

/**
 * Fail-open by design (mirrors logChannelEvent): an audit outage must never
 * break a connector import. Audit metadata carries counts and outcome codes —
 * never payloads or secrets.
 */
export async function logConnectorEvent(admin: ConnectorDb, input: ConnectorAuditInput): Promise<void> {
  const { error } = await admin.from('integration_audit_logs').insert({
    business_id: input.businessId,
    provider: input.connectorType,
    action: input.action,
    actor: input.actor ?? null,
    metadata: input.metadata ?? {},
  })

  if (error) {
    logger.error('Connector audit write failed', {
      businessId: input.businessId,
      connectorType: input.connectorType,
      action: input.action,
      error: error.message,
    })
  }
}
