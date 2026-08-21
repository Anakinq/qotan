/**
 * Channel audit logging (Phase 4.4A).
 *
 * Important channel events land in integration_audit_logs (business-scoped,
 * member-readable, service-role written). We store structured action names and
 * small metadata only — never raw provider payloads, never secrets.
 */

import { logger } from '@/lib/logger'

import type { ChannelDb, ChannelType } from './types'

export const CHANNEL_AUDIT_EVENTS = {
  connectionCreated: 'channel.connection_created',
  connectionUpdated: 'channel.connection_updated',
  connectionEnabled: 'channel.connection_enabled',
  connectionDisabled: 'channel.connection_disabled',
  connectionDeleted: 'channel.connection_deleted',
  connectionConnected: 'channel.connection_connected',
  connectionDisconnected: 'channel.connection_disconnected',
  connectionConfiguring: 'channel.connection_configuring',
  connectionDisconnecting: 'channel.connection_disconnecting',
  connectionVerified: 'channel.connection_verified',
  connectionVerifyFailed: 'channel.connection_verify_failed',
  connectionHealthChecked: 'channel.connection_health_checked',
  connectionHealthCheckFailed: 'channel.connection_health_check_failed',
  secretSet: 'channel.secret_set',
  outboundSecretSet: 'channel.outbound_secret_set',
  webhookRegistered: 'channel.webhook_registered',
  webhookRegisterFailed: 'channel.webhook_register_failed',
  identityCreated: 'channel.identity_created',
  identityLinked: 'channel.identity_linked',
  identityUnlinked: 'channel.identity_unlinked',
  messageReceived: 'channel.message_received',
  messageDuplicate: 'channel.message_duplicate',
  messageRejected: 'channel.message_rejected',
  messageUnsupported: 'channel.message_unsupported',
  webhookRejected: 'channel.webhook_rejected',
  aiCompleted: 'channel.ai_completed',
  aiFailed: 'channel.ai_failed',
  aiSkipped: 'channel.ai_skipped',
  deterministicCompleted: 'channel.deterministic_completed',
  outboundQueued: 'channel.outbound_queued',
  outboundDuplicate: 'channel.outbound_duplicate',
  outboundSent: 'channel.outbound_sent',
  outboundFailed: 'channel.outbound_failed',
  outboundSkipped: 'channel.outbound_skipped',
  outboundRetry: 'channel.outbound_retry',
  outboundExhausted: 'channel.outbound_exhausted',
  inboundClaimed: 'channel.inbound_claimed',
  inboundRetry: 'channel.inbound_retry',
  inboundExhausted: 'channel.inbound_exhausted',
  conversationRead: 'channel.conversation_read',
  conversationUnread: 'channel.conversation_unread',
} as const

export type ChannelAuditEvent = (typeof CHANNEL_AUDIT_EVENTS)[keyof typeof CHANNEL_AUDIT_EVENTS]

export interface ChannelAuditInput {
  businessId: string
  channel: ChannelType
  action: ChannelAuditEvent
  actor?: string | null
  metadata?: Record<string, unknown>
}

/**
 * Fail-open by design (mirrors writeAuditLog): an audit outage must never break
 * message delivery.
 */
export async function logChannelEvent(admin: ChannelDb, input: ChannelAuditInput): Promise<void> {
  const { error } = await admin.from('integration_audit_logs').insert({
    business_id: input.businessId,
    provider: input.channel,
    action: input.action,
    actor: input.actor ?? null,
    metadata: input.metadata ?? {},
  })

  if (error) {
    logger.error('Channel audit write failed', {
      businessId: input.businessId,
      channel: input.channel,
      action: input.action,
      error: error.message,
    })
  }
}
