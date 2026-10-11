/**
 * Channel connection health checks (Phase 4.4F).
 *
 * A health check re-proves a connection's OUTBOUND credential against the
 * provider with the SAME fail-closed probe the 4.4E verify flow uses, and
 * records the result on the health axis — a SEPARATE state from lifecycle:
 *
 *   * 'healthy'   probe succeeded and the connection is moving traffic
 *   * 'degraded'  probe succeeded but the connection has had no inbound or
 *                 outbound traffic inside CHANNEL_HEALTH_STALE_MS (wired and
 *                 verified, not yet proven in production)
 *   * 'error'     probe failed (provider rejected / unreachable / mismatch)
 *   * 'unknown'   explicitly unverifiable: no stored credential, or the
 *                 channel has no probe (web/email/x/tiktok). Default until
 *                 the first successful check.
 *
 * Health is a soft signal on an existing connection: a failed health check on
 * a connected connection marks health 'error' but leaves the lifecycle
 * 'connected' (the manager decides to disconnect). A health check that starts
 * from 'disconnected' or 'error' walks the lifecycle through 'configuring'
 * (visible in the UI while the probe runs) then lands on 'connected' or
 * 'error'. Credentials never leave Vault and never appear in results, audit or
 * logs.
 */

import { logger } from '@/lib/logger'

import { CHANNEL_AUDIT_EVENTS, logChannelEvent } from './audit'
import { getChannelConnection, setConnectionHealth, setConnectionStatus } from './connection'
import { CHANNEL_HEALTH_STALE_MS } from './constants'
import { ChannelConnectionError, ChannelProvisioningError } from './errors'
import { assertLifecycleTransition } from './lifecycle'
import { getChannelOutboundSecret } from './secrets'
import type { ChannelConnectionStatus, ChannelDb, ChannelHealthStatus, ChannelType } from './types'
import { isMetaChannel, verifyConnectionCredentials, type ConnectionVerification } from './verify'

/** Channels that have a server-side verification probe (4.4E). */
export function hasVerificationProbe(channel: ChannelType): boolean {
  return channel === 'telegram' || isMetaChannel(channel) || channel === 'whapi'
}

function connectionHealthReason(code: string): string {
  switch (code) {
    case 'CHANNEL_VERIFY_UNAVAILABLE':
      return 'provider_unreachable'
    case 'CHANNEL_VERIFY_AUTH':
      return 'provider_rejected'
    case 'CHANNEL_VERIFY_MISMATCH':
    case 'CHANNEL_VERIFY_ACCOUNT_REQUIRED':
      return 'account_mismatch'
    case 'CHANNEL_VERIFY_UNSUPPORTED':
      return 'unsupported_channel'
    case 'CHANNEL_VERIFY_CREDENTIAL_MISSING':
      return 'no_credential'
    default:
      return 'probe_failed'
  }
}

function isStale(lastActivity: string | null | undefined, now: Date): boolean {
  if (!lastActivity) return true
  const time = new Date(lastActivity).getTime()
  if (Number.isNaN(time)) return true
  return now.getTime() - time > CHANNEL_HEALTH_STALE_MS
}

export interface HealthCheckResult {
  healthStatus: ChannelHealthStatus
  /** Safe failure reason (never a credential or provider payload). */
  reason?: string
  verification?: ConnectionVerification
}

/**
 * Run a health check on a connection. Fail closed: any probe error records
 * health 'error'; unverifiable connections record the explicit 'unknown'.
 */
export async function runConnectionHealthCheck(
  client: ChannelDb,
  admin: ChannelDb,
  businessId: string,
  connectionId: string,
  actor: string | null,
): Promise<HealthCheckResult> {
  const connection = await getChannelConnection(client, businessId, connectionId)
  if (!connection) {
    throw new ChannelConnectionError('Channel connection not found.')
  }

  const channel = connection.channel

  if (connection.status === 'disconnecting') {
    return { healthStatus: (connection.healthStatus as ChannelHealthStatus) ?? 'unknown' }
  }

  if (!hasVerificationProbe(channel)) {
    await setConnectionHealth(client, businessId, connectionId, 'unknown')
    await logChannelEvent(admin, {
      businessId,
      channel,
      action: CHANNEL_AUDIT_EVENTS.connectionHealthChecked,
      actor,
      metadata: { connectionId, healthStatus: 'unknown', reason: 'unsupported_channel' },
    })
    return { healthStatus: 'unknown', reason: 'unsupported_channel' }
  }

  const credential = await getChannelOutboundSecret(admin, connectionId)
  if (!credential) {
    await setConnectionHealth(client, businessId, connectionId, 'unknown')
    await logChannelEvent(admin, {
      businessId,
      channel,
      action: CHANNEL_AUDIT_EVENTS.connectionHealthChecked,
      actor,
      metadata: { connectionId, healthStatus: 'unknown', reason: 'no_credential' },
    })
    return { healthStatus: 'unknown', reason: 'no_credential' }
  }

  const previousStatus = connection.status as ChannelConnectionStatus
  if (previousStatus !== 'connected') {
    assertLifecycleTransition(previousStatus, 'configuring')
    await setConnectionStatus(client, admin, businessId, connectionId, { status: 'configuring' }, actor)
  }

  let verification: ConnectionVerification
  try {
    verification = await verifyConnectionCredentials(channel, credential, connection.externalAccountId)
  } catch (error) {
    const reason = connectionHealthReason(error instanceof ChannelProvisioningError ? error.code : 'CHANNEL_VERIFY_FAILED')
    const probeStart = previousStatus !== 'connected'
    if (probeStart) {
      try {
        await setConnectionStatus(
          client,
          admin,
          businessId,
          connectionId,
          { status: 'error', lastError: error instanceof ChannelProvisioningError ? error.message : undefined },
          actor,
        )
      } catch (bookkeepingError) {
        logger.error('Failed to record health check failure status', {
          businessId,
          connectionId,
          error: bookkeepingError instanceof Error ? bookkeepingError.message : String(bookkeepingError),
        })
      }
    }
    await setConnectionHealth(client, businessId, connectionId, 'error')
    await logChannelEvent(admin, {
      businessId,
      channel,
      action: CHANNEL_AUDIT_EVENTS.connectionHealthCheckFailed,
      actor,
      metadata: { connectionId, healthStatus: 'error', reason },
    })
    return { healthStatus: 'error', reason }
  }

  if (previousStatus !== 'connected') {
    await setConnectionStatus(client, admin, businessId, connectionId, { status: 'connected' }, actor)
  }

  const fresh = await getChannelConnection(client, businessId, connectionId)
  const stale = isStale(fresh?.lastWebhookAt ?? null, new Date()) && isStale(fresh?.lastOutboundAt ?? null, new Date())
  const healthStatus: ChannelHealthStatus = stale ? 'degraded' : 'healthy'

  await setConnectionHealth(client, businessId, connectionId, healthStatus)
  await logChannelEvent(admin, {
    businessId,
    channel,
    action: CHANNEL_AUDIT_EVENTS.connectionHealthChecked,
    actor,
    metadata: { connectionId, healthStatus },
  })

  return { healthStatus, verification }
}
