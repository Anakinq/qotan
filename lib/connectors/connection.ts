/**
 * Connector connection service (Phase 5).
 *
 * Generic, provider-agnostic lifecycle for one business+connector connection.
 * Connections are managed by business managers (enforced by RLS AND the
 * route's manager gate); the data client passed in is therefore the
 * member-session client. The admin client is used only for audit writes.
 *
 * Connection STATUS is server-driven (configure -> connected -> error/...)
 * and can never be set directly by a manager PATCH; the `enabled` boolean is
 * the separate manager-controlled axis.
 */

import { logger } from '@/lib/logger'

import { CONNECTOR_AUDIT_EVENTS, logConnectorEvent } from './audit'
import type { ConnectorAuditEvent } from './audit'
import { CONNECTOR_TYPES, MAX_CONNECTOR_DISPLAY_NAME_LENGTH } from './constants'
import { ConnectorConnectionError, ConnectorInputError } from './errors'
import type {
  ConnectorConnectionLike,
  ConnectorConnectionStatus,
  ConnectorDb,
  ConnectorType,
} from './types'

export interface CreateConnectorConnectionInput {
  connectorType: ConnectorType
  displayName?: string | null
}

export interface UpdateConnectorConnectionInput {
  displayName?: string | null
  enabled?: boolean | null
}

type ConnectionRow = Record<string, unknown>

/** Legal server-driven status transitions. 'disabled' is terminal until a manager re-provisions. */
const STATUS_TRANSITIONS: Record<ConnectorConnectionStatus, readonly ConnectorConnectionStatus[]> = {
  configuring: ['connected', 'disconnected', 'disabled'],
  connected: ['disconnected', 'disabled', 'error'],
  disconnected: ['connected', 'configuring', 'disabled'],
  error: ['disconnected', 'connected', 'configuring', 'disabled'],
  disabled: ['configuring', 'disconnected'],
}

export function mapConnectorConnectionRow(row: ConnectionRow): ConnectorConnectionLike {
  return {
    id: row.id as string,
    businessId: row.business_id as string,
    connectorType: row.connector_type as ConnectorType,
    displayName: row.display_name as string,
    status: row.status as ConnectorConnectionStatus,
    enabled: Boolean(row.enabled),
    configMetadata: (row.config_metadata as Record<string, unknown> | null) ?? {},
    authSecretId: (row.auth_secret_id as string | null) ?? null,
    lastSyncAt: (row.last_sync_at as string | null) ?? null,
    lastSyncStatus: (row.last_sync_status as ConnectorConnectionLike['lastSyncStatus']) ?? null,
    lastError: (row.last_error as string | null) ?? null,
    lastErrorAt: (row.last_error_at as string | null) ?? null,
    createdAt: (row.created_at as string | null) ?? null,
    updatedAt: (row.updated_at as string | null) ?? null,
  }
}

function assertConnectorType(value: string): ConnectorType {
  if (!(CONNECTOR_TYPES as readonly string[]).includes(value as ConnectorType)) {
    throw new ConnectorInputError(`Unsupported connector "${value}".`)
  }
  return value as ConnectorType
}

export async function listConnectorConnections(
  client: ConnectorDb,
  businessId: string,
): Promise<ConnectorConnectionLike[]> {
  const { data, error } = await client
    .from('connector_connections')
    .select('*')
    .eq('business_id', businessId)
    .order('created_at', { ascending: true })

  if (error) {
    logger.error('Connector connection list failed', { businessId, error: error.message })
    throw error
  }

  return ((data as ConnectionRow[] | null) ?? []).map((row) => mapConnectorConnectionRow(row))
}

export async function getConnectorConnection(
  client: ConnectorDb,
  businessId: string,
  connectionId: string,
): Promise<ConnectorConnectionLike | null> {
  const { data, error } = await client
    .from('connector_connections')
    .select('*')
    .eq('business_id', businessId)
    .eq('id', connectionId)
    .maybeSingle()

  if (error) {
    logger.error('Connector connection lookup failed', { businessId, connectionId, error: error.message })
    throw error
  }

  return data ? mapConnectorConnectionRow(data as ConnectionRow) : null
}

/**
 * Admin-only lookup by id — used by service-role paths (sync, secret access)
 * that already know the owning business. Returns null when absent.
 */
export async function getConnectorConnectionById(
  client: ConnectorDb,
  connectionId: string,
): Promise<ConnectorConnectionLike | null> {
  const { data, error } = await client.from('connector_connections').select('*').eq('id', connectionId).maybeSingle()

  if (error) {
    logger.error('Connector connection lookup failed', { connectionId, error: error.message })
    throw error
  }

  return data ? mapConnectorConnectionRow(data as ConnectionRow) : null
}

/**
 * Sync guard: the connection must exist, belong to the supplied business, be
 * enabled and be in the 'connected' state. Fails CLOSED with a 403 so callers
 * (and the canonical RPCs' shared guard) never leak anything.
 */
export async function assertConnectorConnectionAvailable(
  client: ConnectorDb,
  businessId: string,
  connectionId: string,
): Promise<ConnectorConnectionLike> {
  const connection = await getConnectorConnection(client, businessId, connectionId)

  if (!connection) {
    logger.warn('Connector sync rejected: connection not found', { businessId, connectionId })
    throw new ConnectorConnectionError('Connector connection not found.')
  }

  if (!connection.enabled) {
    logger.warn('Connector sync rejected: connection disabled', { businessId, connectionId })
    throw new ConnectorConnectionError('Connector connection is disabled.', 'CONNECTOR_DISABLED', 403)
  }

  if (connection.status !== 'connected') {
    logger.warn('Connector sync rejected: connection not connected', { businessId, connectionId })
    throw new ConnectorConnectionError(
      'Connector connection is not connected.',
      'CONNECTOR_NOT_CONNECTED',
      403,
    )
  }

  return connection
}

export async function createConnectorConnection(
  client: ConnectorDb,
  admin: ConnectorDb,
  businessId: string,
  input: CreateConnectorConnectionInput,
  actor: string | null,
): Promise<ConnectorConnectionLike> {
  const connectorType = assertConnectorType(input.connectorType)

  const displayName = input.displayName?.trim() ?? connectorType
  if (displayName.length === 0 || displayName.length > MAX_CONNECTOR_DISPLAY_NAME_LENGTH) {
    throw new ConnectorInputError(
      `displayName must be at most ${MAX_CONNECTOR_DISPLAY_NAME_LENGTH} characters.`,
    )
  }

  const { data, error } = await client
    .from('connector_connections')
    .insert({
      business_id: businessId,
      connector_type: connectorType,
      display_name: displayName,
      status: 'configuring',
      enabled: true,
      config_metadata: {},
    })
    .select('*')
    .maybeSingle()

  if (error) {
    logger.error('Connector connection create failed', { businessId, connectorType, error: error.message })
    throw error
  }

  const connection = mapConnectorConnectionRow(data as ConnectionRow)

  await logConnectorEvent(admin, {
    businessId,
    connectorType,
    action: CONNECTOR_AUDIT_EVENTS.connectionCreated,
    actor,
    metadata: { connectionId: connection.id },
  })

  return connection
}

export async function updateConnectorConnection(
  client: ConnectorDb,
  admin: ConnectorDb,
  businessId: string,
  connectionId: string,
  input: UpdateConnectorConnectionInput,
  actor: string | null,
): Promise<ConnectorConnectionLike> {
  const existing = await getConnectorConnection(client, businessId, connectionId)
  if (!existing) {
    throw new ConnectorConnectionError('Connector connection not found.')
  }

  const patch: Record<string, unknown> = {}

  if (input.displayName !== undefined && input.displayName !== null) {
    const displayName = input.displayName.trim()
    if (displayName.length === 0 || displayName.length > MAX_CONNECTOR_DISPLAY_NAME_LENGTH) {
      throw new ConnectorInputError(
        `displayName must be at most ${MAX_CONNECTOR_DISPLAY_NAME_LENGTH} characters.`,
      )
    }
    patch.display_name = displayName
  }

  if (input.enabled !== undefined && input.enabled !== null) {
    patch.enabled = input.enabled
  }

  if (Object.keys(patch).length === 0) {
    return existing
  }

  const { data, error } = await client
    .from('connector_connections')
    .update(patch)
    .eq('business_id', businessId)
    .eq('id', connectionId)
    .select('*')
    .maybeSingle()

  if (error) {
    logger.error('Connector connection update failed', { businessId, connectionId, error: error.message })
    throw error
  }

  const updated = mapConnectorConnectionRow(data as ConnectionRow)

  const auditEvents: ConnectorAuditEvent[] = [CONNECTOR_AUDIT_EVENTS.connectionUpdated]
  if (updated.enabled !== existing.enabled) {
    auditEvents.push(
      updated.enabled ? CONNECTOR_AUDIT_EVENTS.connectionEnabled : CONNECTOR_AUDIT_EVENTS.connectionDisabled,
    )
  }

  for (const action of auditEvents) {
    await logConnectorEvent(admin, {
      businessId,
      connectorType: updated.connectorType,
      action,
      actor,
      metadata: { connectionId },
    })
  }

  return updated
}

export interface SetConnectorStatusInput {
  status: ConnectorConnectionStatus
  /** Safe display text for the 'error' state — never a secret. */
  lastError?: string | null
}

/**
 * Server-driven status transition with an explicit legality table. A manager
 * can never reach here directly; only provisioning/sync flows call this with
 * the service-role client.
 */
export async function setConnectorConnectionStatus(
  client: ConnectorDb,
  admin: ConnectorDb,
  businessId: string,
  connectionId: string,
  input: SetConnectorStatusInput,
  actor: string | null,
): Promise<ConnectorConnectionLike> {
  const existing = await getConnectorConnection(client, businessId, connectionId)
  if (!existing) {
    throw new ConnectorConnectionError('Connector connection not found.')
  }

  const allowed = STATUS_TRANSITIONS[existing.status]
  if (!allowed.includes(input.status)) {
    throw new ConnectorInputError(
      `Cannot move connector connection from "${existing.status}" to "${input.status}".`,
    )
  }

  const patch: Record<string, unknown> = { status: input.status }
  if (input.status === 'connected') {
    patch.last_error = null
    patch.last_error_at = null
  } else if (input.status === 'error') {
    patch.last_error = input.lastError ?? null
    patch.last_error_at = new Date().toISOString()
  } else {
    patch.last_error = null
    patch.last_error_at = null
  }

  const { data, error } = await client
    .from('connector_connections')
    .update(patch)
    .eq('business_id', businessId)
    .eq('id', connectionId)
    .select('*')
    .maybeSingle()

  if (error) {
    logger.error('Connector connection status update failed', { businessId, connectionId, error: error.message })
    throw error
  }
  if (!data) {
    throw new ConnectorConnectionError('Connector connection not found.')
  }

  const updated = mapConnectorConnectionRow(data as ConnectionRow)

  const auditEvents: ConnectorAuditEvent[] = []
  if (updated.status === 'connected') {
    auditEvents.push(CONNECTOR_AUDIT_EVENTS.connectionConnected)
  } else if (updated.status === 'disconnected') {
    auditEvents.push(CONNECTOR_AUDIT_EVENTS.connectionDisconnected)
  } else if (updated.status === 'error') {
    auditEvents.push(CONNECTOR_AUDIT_EVENTS.connectionError)
  }

  for (const action of auditEvents) {
    await logConnectorEvent(admin, {
      businessId,
      connectorType: updated.connectorType,
      action,
      actor,
      metadata: { connectionId },
    })
  }

  return updated
}

export async function deleteConnectorConnection(
  client: ConnectorDb,
  admin: ConnectorDb,
  businessId: string,
  connectionId: string,
  actor: string | null,
): Promise<void> {
  const existing = await getConnectorConnection(client, businessId, connectionId)
  if (!existing) {
    throw new ConnectorConnectionError('Connector connection not found.')
  }

  // Refuse to delete a connection with work in flight (orphans a running job).
  const { data: activeJobs, error: countError } = await client
    .from('connector_sync_jobs')
    .select('id')
    .eq('business_id', businessId)
    .eq('connection_id', connectionId)
    .in('status', ['pending', 'running'])

  if (countError) {
    logger.error('Connector connection delete job check failed', { businessId, connectionId, error: countError.message })
    throw countError
  }
  if ((activeJobs as unknown[] | null)?.length) {
    throw new ConnectorConnectionError(
      'This connector connection has sync jobs in progress. Wait for them to finish before deleting.',
      'CONNECTOR_DELETE_ACTIVE_JOBS',
      409,
    )
  }

  const { data: deleted, error } = await client
    .from('connector_connections')
    .delete()
    .eq('business_id', businessId)
    .eq('id', connectionId)
    .select('id')
    .maybeSingle()

  if (error) {
    logger.error('Connector connection delete failed', { businessId, connectionId, error: error.message })
    throw error
  }

  if (!deleted) {
    throw new ConnectorConnectionError(
      'You do not have permission to delete this connector connection.',
      'CONNECTOR_DELETE_DENIED',
      403,
    )
  }

  await logConnectorEvent(admin, {
    businessId,
    connectorType: existing.connectorType,
    action: CONNECTOR_AUDIT_EVENTS.connectionDeleted,
    actor,
    metadata: { connectionId },
  })
}
