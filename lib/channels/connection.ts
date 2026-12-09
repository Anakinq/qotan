/**
 * Channel connection service (Phase 4.4A).
 *
 * Generic, provider-agnostic lifecycle for one business+channel. Connections
 * are managed by business managers (enforced by RLS AND the route's manager
 * gate); the data client passed in is therefore the member-session client. The
 * admin client is used only for audit writes (integration_audit_logs has no
 * member insert policy).
 */

import { logger } from '@/lib/logger'

import { CHANNEL_AUDIT_EVENTS, logChannelEvent } from './audit'
import type { ChannelAuditEvent } from './audit'
import { CHANNEL_TYPES, MAX_DISPLAY_NAME_LENGTH, MAX_EXTERNAL_ACCOUNT_ID_LENGTH } from './constants'
import { ChannelConnectionError, ChannelDisabledError, ChannelInputError } from './errors'
import type { ChannelConnectionLike, ChannelConnectionStatus, ChannelDb, ChannelHealthStatus, ChannelType } from './types'

export interface CreateConnectionInput {
  channel: ChannelType
  displayName?: string | null
  externalAccountId?: string | null
}

export interface UpdateConnectionInput {
  displayName?: string | null
  externalAccountId?: string | null
  enabled?: boolean | null
  /** Per-direction control (Phase 4.4F). */
  inboundEnabled?: boolean | null
  outboundEnabled?: boolean | null
}

type ConnectionRow = Record<string, unknown>

export function mapChannelConnectionRow(row: ConnectionRow): ChannelConnectionLike {
  return {
    id: row.id as string,
    businessId: row.business_id as string,
    channel: row.channel as ChannelType,
    displayName: row.display_name as string,
    externalAccountId: (row.external_account_id as string | null) ?? null,
    status: row.status as ChannelConnectionStatus,
    enabled: Boolean(row.enabled),
    configMetadata: (row.config_metadata as Record<string, unknown> | null) ?? {},
    webhookSecretId: (row.webhook_secret_id as string | null) ?? null,
    metaAppSecretId: (row.meta_app_secret_id as string | null) ?? null,
    outboundSecretId: (row.outbound_secret_id as string | null) ?? null,
    inboundEnabled: (row.inbound_enabled as boolean | null) ?? true,
    outboundEnabled: (row.outbound_enabled as boolean | null) ?? true,
    healthStatus: (row.health_status as ChannelConnectionLike['healthStatus']) ?? 'unknown',
    lastHealthCheckAt: (row.last_health_check_at as string | null) ?? null,
    lastError: (row.last_error as string | null) ?? null,
    lastErrorAt: (row.last_error_at as string | null) ?? null,
    lastWebhookAt: (row.last_webhook_at as string | null) ?? null,
    lastOutboundAt: (row.last_outbound_at as string | null) ?? null,
    connectedAt: (row.connected_at as string | null) ?? null,
  }
}

function assertChannelType(value: string): ChannelType {
  if (!(CHANNEL_TYPES as readonly string[]).includes(value)) {
    throw new ChannelInputError(`Unsupported channel "${value}".`)
  }
  return value as ChannelType
}

export async function listChannelConnections(client: ChannelDb, businessId: string): Promise<ChannelConnectionLike[]> {
  const { data, error } = await client
    .from('channel_connections')
    .select('*')
    .eq('business_id', businessId)
    .order('created_at', { ascending: true })

  if (error) {
    logger.error('Channel connection list failed', { businessId, error: error.message })
    throw error
  }

  return ((data as ConnectionRow[] | null) ?? []).map((row) => mapChannelConnectionRow(row))
}

export async function getChannelConnection(
  client: ChannelDb,
  businessId: string,
  connectionId: string,
): Promise<ChannelConnectionLike | null> {
  const { data, error } = await client
    .from('channel_connections')
    .select('*')
    .eq('business_id', businessId)
    .eq('id', connectionId)
    .maybeSingle()

  if (error) {
    logger.error('Channel connection lookup failed', { businessId, connectionId, error: error.message })
    throw error
  }

  return data ? mapChannelConnectionRow(data as ConnectionRow) : null
}

export async function getChannelConnectionByChannel(
  client: ChannelDb,
  businessId: string,
  channel: ChannelType,
): Promise<ChannelConnectionLike | null> {
  const { data, error } = await client
    .from('channel_connections')
    .select('*')
    .eq('business_id', businessId)
    .eq('channel', channel)
    .maybeSingle()

  if (error) {
    logger.error('Channel connection lookup failed', { businessId, channel, error: error.message })
    throw error
  }

  return data ? mapChannelConnectionRow(data as ConnectionRow) : null
}

/**
 * Ingestion guard: the connection must exist, belong to the business, be
 * enabled, and have INBOUND enabled (Phase 4.4F per-direction control). A
 * missing or disabled connection fails CLOSED with a 403 so the caller can
 * respond without leaking anything.
 */
export async function assertChannelConnectionEnabled(
  client: ChannelDb,
  businessId: string,
  channel: ChannelType,
): Promise<ChannelConnectionLike> {
  const connection = await getChannelConnectionByChannel(client, businessId, channel)

  if (!connection) {
    logger.warn('Inbound message rejected: channel not configured', { businessId, channel })
    throw new ChannelDisabledError(`Channel "${channel}" is not configured for this business.`)
  }

  if (!connection.enabled) {
    logger.warn('Inbound message rejected: channel disabled', { businessId, channel })
    throw new ChannelDisabledError(`Channel "${channel}" is disabled for this business.`)
  }

  if (connection.inboundEnabled === false) {
    logger.warn('Inbound message rejected: inbound disabled', { businessId, channel })
    throw new ChannelDisabledError(`Inbound delivery is disabled for the "${channel}" channel.`)
  }

  return connection
}

export async function createChannelConnection(
  client: ChannelDb,
  admin: ChannelDb,
  businessId: string,
  input: CreateConnectionInput,
  actor: string | null,
): Promise<ChannelConnectionLike> {
  const channel = assertChannelType(input.channel)

  const displayName = input.displayName?.trim() ?? channel
  if (displayName.length === 0 || displayName.length > MAX_DISPLAY_NAME_LENGTH) {
    throw new ChannelInputError(`displayName must be at most ${MAX_DISPLAY_NAME_LENGTH} characters.`)
  }

  const externalAccountId = input.externalAccountId?.trim() ?? null
  if (externalAccountId !== null && externalAccountId.length > MAX_EXTERNAL_ACCOUNT_ID_LENGTH) {
    throw new ChannelInputError(`externalAccountId must be at most ${MAX_EXTERNAL_ACCOUNT_ID_LENGTH} characters.`)
  }

  const { data, error } = await client
    .from('channel_connections')
    .insert({
      business_id: businessId,
      channel,
      display_name: displayName,
      external_account_id: externalAccountId,
      status: 'disconnected',
      enabled: true,
      config_metadata: {},
    })
    .select('*')
    .maybeSingle()

  if (error) {
    if ((error as { code?: string }).code === '23505') {
      throw new ChannelConnectionError(
        `A "${channel}" channel already exists for this business.`,
        'CHANNEL_CONNECTION_EXISTS',
        409,
      )
    }
    logger.error('Channel connection create failed', { businessId, channel, error: error.message })
    throw error
  }

  const connection = mapChannelConnectionRow(data as ConnectionRow)

  await logChannelEvent(admin, {
    businessId,
    channel,
    action: CHANNEL_AUDIT_EVENTS.connectionCreated,
    actor,
    metadata: { connectionId: connection.id },
  })

  return connection
}

export async function updateChannelConnection(
  client: ChannelDb,
  admin: ChannelDb,
  businessId: string,
  connectionId: string,
  input: UpdateConnectionInput,
  actor: string | null,
): Promise<ChannelConnectionLike> {
  const existing = await getChannelConnection(client, businessId, connectionId)
  if (!existing) {
    throw new ChannelConnectionError('Channel connection not found.')
  }

  const patch: Record<string, unknown> = {}

  if (input.displayName !== undefined && input.displayName !== null) {
    const displayName = input.displayName.trim()
    if (displayName.length === 0 || displayName.length > MAX_DISPLAY_NAME_LENGTH) {
      throw new ChannelInputError(`displayName must be at most ${MAX_DISPLAY_NAME_LENGTH} characters.`)
    }
    patch.display_name = displayName
  }

  if (input.externalAccountId !== undefined && input.externalAccountId !== null) {
    const externalAccountId = input.externalAccountId.trim()
    if (externalAccountId.length > MAX_EXTERNAL_ACCOUNT_ID_LENGTH) {
      throw new ChannelInputError(`externalAccountId must be at most ${MAX_EXTERNAL_ACCOUNT_ID_LENGTH} characters.`)
    }
    patch.external_account_id = externalAccountId
  }

  if (input.enabled !== undefined && input.enabled !== null) {
    patch.enabled = input.enabled
  }

  if (input.inboundEnabled !== undefined && input.inboundEnabled !== null) {
    patch.inbound_enabled = input.inboundEnabled
  }

  if (input.outboundEnabled !== undefined && input.outboundEnabled !== null) {
    patch.outbound_enabled = input.outboundEnabled
  }

  if (Object.keys(patch).length === 0) {
    return existing
  }

  const { data, error } = await client
    .from('channel_connections')
    .update(patch)
    .eq('business_id', businessId)
    .eq('id', connectionId)
    .select('*')
    .maybeSingle()

  if (error) {
    logger.error('Channel connection update failed', { businessId, connectionId, error: error.message })
    throw error
  }

  const updated = mapChannelConnectionRow(data as ConnectionRow)

  const auditEvents: ChannelAuditEvent[] = [CHANNEL_AUDIT_EVENTS.connectionUpdated]
  if (updated.enabled !== existing.enabled) {
    auditEvents.push(updated.enabled ? CHANNEL_AUDIT_EVENTS.connectionEnabled : CHANNEL_AUDIT_EVENTS.connectionDisabled)
  }

  for (const action of auditEvents) {
    await logChannelEvent(admin, {
      businessId,
      channel: updated.channel,
      action,
      actor,
      metadata: { connectionId },
    })
  }

  return updated
}

export interface SetConnectionStatusInput {
  status: ChannelConnectionStatus
  /** Safe display text for the 'error' state — never a secret. */
  lastError?: string | null
  lastErrorAt?: string | null
}

/**
 * Record a connection's health outcome (Phase 4.4F). Stamps
 * last_health_check_at. Auditing is the caller's responsibility.
 */
export async function setConnectionHealth(
  client: ChannelDb,
  businessId: string,
  connectionId: string,
  healthStatus: ChannelHealthStatus,
): Promise<void> {
  const { error } = await client
    .from('channel_connections')
    .update({ health_status: healthStatus, last_health_check_at: new Date().toISOString() })
    .eq('business_id', businessId)
    .eq('id', connectionId)

  if (error) {
    logger.error('Channel connection health update failed', { businessId, connectionId, error: error.message })
    throw error
  }
}

/**
 * Server-driven status transition (Phase 4.4E verification/provisioning).
 *
 * Unlike updateChannelConnection (manager PATCH), this is called by the
 * provisioning service with the service-role context when a verify probe
 * succeeds or fails. 'connected' clears the last error and stamps
 * connected_at; 'error' records a safe failure; 'disconnected' clears both.
 */
export async function setConnectionStatus(
  client: ChannelDb,
  admin: ChannelDb,
  businessId: string,
  connectionId: string,
  input: SetConnectionStatusInput,
  actor: string | null,
): Promise<ChannelConnectionLike> {
  const existing = await getChannelConnection(client, businessId, connectionId)
  if (!existing) {
    throw new ChannelConnectionError('Channel connection not found.')
  }

  const patch: Record<string, unknown> = { status: input.status }
  if (input.status === 'connected') {
    patch.connected_at = new Date().toISOString()
    patch.last_error = null
    patch.last_error_at = null
  } else if (input.status === 'error') {
    patch.last_error = input.lastError ?? null
    patch.last_error_at = input.lastErrorAt ?? new Date().toISOString()
  } else {
    patch.last_error = null
    patch.last_error_at = null
    patch.connected_at = null
  }

  const { data, error } = await client
    .from('channel_connections')
    .update(patch)
    .eq('business_id', businessId)
    .eq('id', connectionId)
    .select('*')
    .maybeSingle()

  if (error) {
    logger.error('Channel connection status update failed', { businessId, connectionId, error: error.message })
    throw error
  }
  if (!data) {
    throw new ChannelConnectionError('Channel connection not found.')
  }

  const updated = mapChannelConnectionRow(data as ConnectionRow)

  const auditEvents: ChannelAuditEvent[] = []
  if (updated.status === 'connected') {
    auditEvents.push(CHANNEL_AUDIT_EVENTS.connectionConnected)
  } else if (updated.status === 'disconnected') {
    auditEvents.push(CHANNEL_AUDIT_EVENTS.connectionDisconnected)
  } else if (updated.status === 'configuring') {
    auditEvents.push(CHANNEL_AUDIT_EVENTS.connectionConfiguring)
  } else if (updated.status === 'disconnecting') {
    auditEvents.push(CHANNEL_AUDIT_EVENTS.connectionDisconnecting)
  }

  for (const action of auditEvents) {
    await logChannelEvent(admin, {
      businessId,
      channel: updated.channel,
      action,
      actor,
      metadata: { connectionId },
    })
  }

  return updated
}

export async function deleteChannelConnection(
  client: ChannelDb,
  admin: ChannelDb,
  businessId: string,
  connectionId: string,
  actor: string | null,
): Promise<void> {
  const existing = await getChannelConnection(client, businessId, connectionId)
  if (!existing) {
    throw new ChannelConnectionError('Channel connection not found.')
  }

  const { data: deleted, error } = await client
    .from('channel_connections')
    .delete()
    .eq('business_id', businessId)
    .eq('id', connectionId)
    .select('id')
    .maybeSingle()

  if (error) {
    logger.error('Channel connection delete failed', { businessId, connectionId, error: error.message })
    throw error
  }

  if (!deleted) {
    // RLS filters DELETE to zero rows without erroring, so a member who can
    // view but not manage a connection would otherwise "succeed" silently.
    throw new ChannelConnectionError(
      'You do not have permission to delete this channel connection.',
      'CHANNEL_CONNECTION_DELETE_DENIED',
      403,
    )
  }

  await logChannelEvent(admin, {
    businessId,
    channel: existing.channel,
    action: CHANNEL_AUDIT_EVENTS.connectionDeleted,
    actor,
    metadata: { connectionId },
  })
}
