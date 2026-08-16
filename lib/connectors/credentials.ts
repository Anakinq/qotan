/**
 * Connector credential handling (Phase 5).
 *
 * Credentials ALWAYS live in Supabase Vault as ONE JSON envelope per
 * connection. The server writes them through the public.create_secret RPC
 * (migration 003) and binds the resulting secret id to
 * connector_connections.auth_secret_id. The only read path is
 * public.get_connector_secret(p_connection_id) (migration 015), which is
 * security-definer and granted to the service role alone — business sessions
 * can never resolve a credential. Credential material never appears in any
 * connector payload, audit event, DTO or connection row.
 */

import { logger } from '@/lib/logger'

import { CONNECTOR_AUDIT_EVENTS, logConnectorEvent } from './audit'
import { getConnectorConnectionById } from './connection'
import { ConnectorConnectionError, ConnectorSecretError } from './errors'
import type { ConnectorCredentials, ConnectorDb } from './types'

export function connectorSecretName(connectionId: string): string {
  return `connector_connection:${connectionId}`
}

/**
 * Write a connector's credential envelope to Vault and return its secret id.
 * The envelope is keyed to the connection so it can be rotated/replaced
 * without touching the connection row. Returns null when no envelope is set.
 */
export async function writeConnectorSecret(
  admin: ConnectorDb,
  connectionId: string,
  credentials: ConnectorCredentials,
): Promise<string | null> {
  const envelope = JSON.stringify(credentials)
  if (envelope.length > 8192) {
    throw new ConnectorSecretError('Connector credential envelope is too large.')
  }

  const { data, error } = await admin.rpc('create_secret', {
    secret: envelope,
    name: connectorSecretName(connectionId),
  })

  if (error) {
    logger.error('Connector secret write failed', { connectionId, error: error.message })
    throw new ConnectorSecretError('Unable to store connector credentials.')
  }

  return data as string
}

/** Bind (or clear, with null) a connection's Vault credential reference. */
export async function bindConnectorSecret(
  admin: ConnectorDb,
  connectionId: string,
  secretId: string | null,
): Promise<void> {
  const { error } = await admin.from('connector_connections').update({ auth_secret_id: secretId }).eq('id', connectionId)

  if (error) {
    logger.error('Connector secret bind failed', { connectionId, error: error.message })
    throw new ConnectorSecretError('Unable to bind connector credentials.')
  }
}

/**
 * Read a connection's decrypted credential envelope. Returns null when no
 * envelope is configured. Never log the returned value.
 */
export async function getConnectorCredentials(
  admin: ConnectorDb,
  connectionId: string,
): Promise<ConnectorCredentials | null> {
  const { data, error } = await admin.rpc('get_connector_secret', { p_connection_id: connectionId })

  if (error) {
    logger.error('Connector secret read failed', { connectionId, error: error.message })
    throw new ConnectorSecretError('Unable to read connector credentials.')
  }

  if (!data) return null

  if (typeof data === 'object' && data !== null) {
    return data as ConnectorCredentials
  }

  // Fallback: accept a JSON-encoded envelope for robustness.
  try {
    const parsed: unknown = JSON.parse(String(data))
    if (typeof parsed === 'object' && parsed !== null) {
      return parsed as ConnectorCredentials
    }
  } catch {
    // Not JSON — treat as absent rather than crash.
  }

  return null
}

/**
 * Manager-only: replace a connection's credential envelope in Vault and bind
 * it to the connection. Verifies the connection belongs to the supplied
 * business with the service-role client. Secret material is never returned.
 */
export async function setConnectorConnectionCredentials(
  admin: ConnectorDb,
  businessId: string,
  connectionId: string,
  credentials: ConnectorCredentials,
  actor: string | null,
): Promise<void> {
  const connection = await getConnectorConnectionById(admin, connectionId)
  if (!connection || connection.businessId !== businessId) {
    throw new ConnectorConnectionError('Connector connection not found.')
  }

  const hadSecret = connection.authSecretId !== null
  const secretId = await writeConnectorSecret(admin, connectionId, credentials)
  await bindConnectorSecret(admin, connectionId, secretId)

  await logConnectorEvent(admin, {
    businessId,
    connectorType: connection.connectorType,
    action: hadSecret ? CONNECTOR_AUDIT_EVENTS.secretUpdated : CONNECTOR_AUDIT_EVENTS.secretSet,
    actor,
    metadata: { connectionId },
  })
}
