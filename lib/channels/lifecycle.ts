/**
 * Channel connection lifecycle (Phase 4.4F).
 *
 * The lifecycle is a strict state machine and is the ONLY way a connection's
 * status changes:
 *
 *   DISCONNECTED -> CONFIGURING -> CONNECTED -> DISCONNECTING -> DISCONNECTED
 *                        |              |
 *                        +--> ERROR <---+     (verify / health probe failed,
 *                                              fail closed)
 *
 *   * 'configuring'   entered when a verify or health probe begins against a
 *                     connection that is not yet live.
 *   * 'error'         a probe failed; safe reason recorded. Retrying verify
 *                     moves back through 'configuring'.
 *   * 'disconnecting' entered when a manager disconnects; the transition to
 *                     'disconnected' clears connected_at and resets health to
 *                     the explicit 'unknown' default.
 *
 * Managers never hand-set status — the PATCH API accepts settings only. Every
 * transition is audit-logged.
 */

import { logger } from '@/lib/logger'

import { CHANNEL_AUDIT_EVENTS, logChannelEvent } from './audit'
import { getChannelConnection, setConnectionHealth, setConnectionStatus } from './connection'
import { ChannelConnectionError, ChannelInputError } from './errors'
import type { ChannelConnectionStatus, ChannelDb } from './types'

export const CHANNEL_LIFECYCLE_TRANSITIONS: Record<ChannelConnectionStatus, readonly ChannelConnectionStatus[]> = {
  disconnected: ['configuring', 'error'],
  configuring: ['connected', 'error'],
  connected: ['disconnecting'],
  disconnecting: ['disconnected'],
  error: ['configuring', 'disconnecting'],
}

/**
 * Assert a lifecycle transition is allowed. Throws ChannelInputError (400) on
 * any move the state machine forbids.
 */
export function assertLifecycleTransition(
  from: ChannelConnectionStatus,
  to: ChannelConnectionStatus,
): void {
  const allowed = CHANNEL_LIFECYCLE_TRANSITIONS[from]
  if (!allowed.includes(to)) {
    throw new ChannelInputError(`Invalid channel lifecycle transition "${from}" -> "${to}".`)
  }
}

/**
 * Manager-initiated disconnect: CONNECTED / CONFIGURING / ERROR ->
 * DISCONNECTING -> DISCONNECTED. Idempotent: an already-disconnected (or
 * mid-disconnect) connection returns unchanged. Disconnect clears connected_at
 * and resets health to the explicit 'unknown' default — a disconnected channel
 * is unverified by definition.
 */
export async function disconnectChannelConnection(
  client: ChannelDb,
  admin: ChannelDb,
  businessId: string,
  connectionId: string,
  actor: string | null,
) {
  const existing = await getChannelConnection(client, businessId, connectionId)
  if (!existing) {
    throw new ChannelConnectionError('Channel connection not found.')
  }

  if (existing.status === 'disconnected' || existing.status === 'disconnecting') {
    return existing
  }

  await setConnectionStatus(client, admin, businessId, connectionId, { status: 'disconnecting' }, actor)
  const disconnected = await setConnectionStatus(client, admin, businessId, connectionId, { status: 'disconnected' }, actor)

  await setConnectionHealth(client, businessId, connectionId, 'unknown')

  await logChannelEvent(admin, {
    businessId,
    channel: disconnected.channel,
    action: CHANNEL_AUDIT_EVENTS.connectionDisconnected,
    actor,
    metadata: { connectionId, previousStatus: existing.status },
  })

  logger.info('Channel connection disconnected', { businessId, connectionId, previousStatus: existing.status })

  return disconnected
}
