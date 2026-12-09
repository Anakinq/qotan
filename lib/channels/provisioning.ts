/**
 * Channel connection provisioning (Phase 4.4E).
 *
 * Manager-driven lifecycle: store inbound/outbound credentials in Vault, bind
 * them to the connection, prove the outbound credential against the provider
 * with a verify probe, and transition the connection to 'connected' — or
 * 'error' with a safe failure reason. Every action is audit-logged.
 *
 * Secrets NEVER leave Vault: the only reads are for provider probes and
 * webhook registration, and the values are never returned, logged, or stored
 * outside the RPC boundary.
 */

import { logger } from '@/lib/logger'

import { CHANNEL_AUDIT_EVENTS, logChannelEvent } from './audit'
import { getChannelConnection, setConnectionHealth, setConnectionStatus } from './connection'
import { ChannelConnectionError, ChannelInputError } from './errors'
import { ChannelProvisioningError } from './errors'
import { assertLifecycleTransition } from './lifecycle'
import {
  bindChannelMetaAppSecret,
  bindChannelOutboundSecret,
  bindChannelSecret,
  getChannelMetaAppSecret,
  getChannelOutboundSecret,
  getChannelSecret,
  writeChannelMetaAppSecret,
  writeChannelOutboundSecret,
  writeChannelSecret,
} from './secrets'
import type { ChannelDb, ChannelType } from './types'
import { isMetaChannel, verifyConnectionCredentials, type ConnectionVerification } from './verify'
import { WHAPI_BASE_URL } from './providers/meta/whapi'

export interface ProvisionSecretsInput {
  /** Inbound webhook-verification secret. null = leave unchanged. */
  inboundSecret?: string | null
  /** Meta App Secret for WhatsApp POST signatures; distinct from inboundSecret. */
  metaAppSecret?: string | null
  /** Outbound provider credential (bot token / access token). null = leave unchanged. */
  outboundSecret?: string | null
}

export interface ProvisionSecretsResult {
  inboundConfigured: boolean
  metaAppSecretConfigured?: boolean
  outboundConfigured: boolean
}

/** Store and bind secrets for a connection. Returns configured booleans only. */
export async function setConnectionSecrets(
  admin: ChannelDb,
  businessId: string,
  connectionId: string,
  input: ProvisionSecretsInput,
  actor: string | null,
): Promise<ProvisionSecretsResult> {
  const connection = await getChannelConnection(admin, businessId, connectionId)
  if (!connection) {
    throw new ChannelConnectionError('Channel connection not found.')
  }

  let inboundConfigured = connection.webhookSecretId !== null
  let metaAppSecretConfigured = connection.metaAppSecretId !== null
  let outboundConfigured = connection.outboundSecretId !== null

  if (input.metaAppSecret !== undefined && input.metaAppSecret !== null && connection.channel !== 'whatsapp') {
    throw new ChannelInputError('A Meta App Secret can only be configured for WhatsApp.')
  }

  if (input.inboundSecret !== undefined && input.inboundSecret !== null) {
    const secretId = await writeChannelSecret(admin, connectionId, input.inboundSecret)
    await bindChannelSecret(admin, connectionId, secretId)
    inboundConfigured = true
    await logChannelEvent(admin, {
      businessId,
      channel: connection.channel,
      action: CHANNEL_AUDIT_EVENTS.secretSet,
      actor,
      metadata: { connectionId },
    })
  }

  if (input.metaAppSecret !== undefined && input.metaAppSecret !== null) {
    const secretId = await writeChannelMetaAppSecret(admin, connectionId, input.metaAppSecret)
    await bindChannelMetaAppSecret(admin, connectionId, secretId)
    metaAppSecretConfigured = true
    await logChannelEvent(admin, {
      businessId,
      channel: connection.channel,
      action: CHANNEL_AUDIT_EVENTS.secretSet,
      actor,
      metadata: { connectionId, purpose: 'meta_app_secret' },
    })
  }

  if (input.outboundSecret !== undefined && input.outboundSecret !== null) {
    const secretId = await writeChannelOutboundSecret(admin, connectionId, input.outboundSecret)
    await bindChannelOutboundSecret(admin, connectionId, secretId)
    outboundConfigured = true
    await logChannelEvent(admin, {
      businessId,
      channel: connection.channel,
      action: CHANNEL_AUDIT_EVENTS.outboundSecretSet,
      actor,
      metadata: { connectionId },
    })
  }

  return {
    inboundConfigured,
    ...(connection.channel === 'whatsapp' ? { metaAppSecretConfigured } : {}),
    outboundConfigured,
  }
}

export interface VerifyConnectionInput {
  /** Optional override / seed for the account id the probe must match. */
  externalAccountId?: string | null
}

export interface VerifyConnectionResult {
  status: 'connected' | 'error'
  verification: ConnectionVerification
  connection: Awaited<ReturnType<typeof getChannelConnection>>
}

function safeErrorText(error: unknown): string {
  if (error instanceof ChannelProvisioningError) {
    return error.message
  }
  if (error instanceof Error) {
    return 'Provider verification failed.'
  }
  return 'Provider verification failed.'
}

/**
 * Verify a connection's outbound credential against the provider and
 * transition the connection accordingly. Fail closed: any probe error leaves
 * the connection in 'error' with a safe reason (and is audit-logged).
 */
export async function verifyConnection(
  client: ChannelDb,
  admin: ChannelDb,
  businessId: string,
  connectionId: string,
  input: VerifyConnectionInput,
  actor: string | null,
): Promise<VerifyConnectionResult> {
  const connection = await getChannelConnection(client, businessId, connectionId)
  if (!connection) {
    throw new ChannelConnectionError('Channel connection not found.')
  }

  let externalAccountId = connection.externalAccountId
  if (input.externalAccountId !== undefined && input.externalAccountId !== null) {
    externalAccountId = input.externalAccountId.trim()
  }

  const credential = await getChannelOutboundSecret(admin, connectionId)
  if (!credential) {
    throw new ChannelProvisioningError(
      'No outbound credential is configured for this connection. Store the outbound secret first.',
      'CHANNEL_VERIFY_CREDENTIAL_MISSING',
      422,
    )
  }

  // Enter the visible lifecycle state before the probe runs. A connection that
  // is already live stays 'connected' (verify is a re-proof, not a reconnect).
  const enteringVerify = connection.status !== 'connected'
  if (enteringVerify) {
    assertLifecycleTransition(connection.status, 'configuring')
    await setConnectionStatus(client, admin, businessId, connectionId, { status: 'configuring' }, actor)
  }

  let verification: ConnectionVerification
  try {
    verification = await verifyConnectionCredentials(connection.channel, credential, externalAccountId)
  } catch (error) {
    const reason = safeErrorText(error)
    try {
      await setConnectionStatus(client, admin, businessId, connectionId, { status: 'error', lastError: reason }, actor)
      await setConnectionHealth(client, businessId, connectionId, 'error')
      await logChannelEvent(admin, {
        businessId,
        channel: connection.channel,
        action: CHANNEL_AUDIT_EVENTS.connectionVerifyFailed,
        actor,
        metadata: { connectionId, reason },
      })
    } catch (bookkeepingError) {
      logger.error('Failed to record connection verification failure', {
        businessId,
        connectionId,
        error: bookkeepingError instanceof Error ? bookkeepingError.message : String(bookkeepingError),
      })
    }
    throw error
  }

  if (input.externalAccountId !== undefined && input.externalAccountId !== null && externalAccountId !== connection.externalAccountId) {
    const { error } = await client
      .from('channel_connections')
      .update({ external_account_id: externalAccountId })
      .eq('business_id', businessId)
      .eq('id', connectionId)

    if (error) {
      logger.error('Connection external account id update failed', { businessId, connectionId, error: error.message })
      throw error
    }
  }

  const updated = await setConnectionStatus(client, admin, businessId, connectionId, { status: 'connected' }, actor)
  await setConnectionHealth(client, businessId, connectionId, 'healthy')

  await logChannelEvent(admin, {
    businessId,
    channel: connection.channel,
    action: CHANNEL_AUDIT_EVENTS.connectionVerified,
    actor,
    metadata: {
      connectionId,
      providerAccountId: verification.verifiedAccountId,
      accountIdMatched: verification.accountIdMatched,
    },
  })

  return { status: 'connected', verification, connection: updated }
}

export interface RegisterWebhookInput {
  /** Optional override for the public base URL (defaults to NEXT_PUBLIC_APP_URL). */
  url?: string
}

export interface RegisterWebhookResult {
  registered: boolean
  channel: ChannelType
  webhookUrl: string
  secretConfigured: boolean
  details?: string
}

function normalizeBaseUrl(base: string): string {
  return base.trim().replace(/\/+$/, '')
}

/**
 * Register the business+channel webhook with the provider (or, where no
 * provider API exists for app-credential-less flows, return the exact
 * dashboard configuration).
 *
 *   * Telegram: calls setWebhook with the inbound Vault secret as
 *     secret_token — signed delivery end-to-end.
 *   * Meta channels: webhooks are app-scoped and configured in the Meta
 *     developer dashboard (requires app credentials we deliberately never
 *     store). We return the exact URL/verify-token configuration to paste.
 */
export async function registerWebhook(
  admin: ChannelDb,
  businessId: string,
  connectionId: string,
  input: RegisterWebhookInput,
  actor: string | null,
  appBaseUrl?: string | null,
): Promise<RegisterWebhookResult> {
  const connection = await getChannelConnection(admin, businessId, connectionId)
  if (!connection) {
    throw new ChannelConnectionError('Channel connection not found.')
  }

  const base = input.url?.trim() ? normalizeBaseUrl(input.url) : normalizeBaseUrl(appBaseUrl ?? '')
  if (!base) {
    throw new ChannelProvisioningError('Webhook URL is required.', 'CHANNEL_WEBHOOK_URL_REQUIRED', 422)
  }

  const webhookUrl = `${base}/api/webhooks/${connection.channel}?businessId=${encodeURIComponent(businessId)}`

  if (connection.channel === 'telegram') {
    const token = await getChannelOutboundSecret(admin, connectionId)
    if (!token) {
      throw new ChannelProvisioningError(
        'No Telegram bot token is configured. Store the outbound secret first.',
        'CHANNEL_WEBHOOK_CREDENTIAL_MISSING',
        422,
      )
    }
    const secretToken = await getChannelSecret(admin, connectionId)
    const payload: Record<string, unknown> = {
      url: webhookUrl,
      allowed_updates: ['message'],
      drop_pending_updates: true,
    }
    if (secretToken) {
      payload.secret_token = secretToken
    }

    const { outboundFetch } = await import('./outbound/http')
    const { TELEGRAM_API_BASE_URL } = await import('./providers/telegram')
    let response
    try {
      response = await outboundFetch(`${TELEGRAM_API_BASE_URL}/bot${token.trim()}/setWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    } catch {
      await logChannelEvent(admin, {
        businessId,
        channel: connection.channel,
        action: CHANNEL_AUDIT_EVENTS.webhookRegisterFailed,
        actor,
        metadata: { connectionId, reason: 'provider_unreachable' },
      })
      throw new ChannelProvisioningError(
        'Telegram could not be reached for webhook registration.',
        'CHANNEL_WEBHOOK_REGISTER_FAILED',
        422,
      )
    }

    const body = typeof response.body === 'object' && response.body !== null ? (response.body as Record<string, unknown>) : null
    if (!body || body.ok !== true) {
      await logChannelEvent(admin, {
        businessId,
        channel: connection.channel,
        action: CHANNEL_AUDIT_EVENTS.webhookRegisterFailed,
        actor,
        metadata: { connectionId, reason: 'provider_rejected' },
      })
      throw new ChannelProvisioningError(
        'Telegram rejected the webhook registration.',
        'CHANNEL_WEBHOOK_REGISTER_FAILED',
        422,
      )
    }

    await logChannelEvent(admin, {
      businessId,
      channel: connection.channel,
      action: CHANNEL_AUDIT_EVENTS.webhookRegistered,
      actor,
      metadata: { connectionId, webhookUrl },
    })
    return {
      registered: true,
      channel: 'telegram',
      webhookUrl,
      secretConfigured: Boolean(secretToken),
    }
  }

  if (connection.channel === 'whapi') {
    const token = await getChannelOutboundSecret(admin, connectionId)
    if (!token) {
      throw new ChannelProvisioningError(
        'No Whapi token is configured. Store the outbound secret first.',
        'CHANNEL_WEBHOOK_CREDENTIAL_MISSING',
        422,
      )
    }
    const secretToken = await getChannelSecret(admin, connectionId)
    const payload: Record<string, unknown> = {
      url: webhookUrl,
      // Whapi doesn't have a direct equivalent to Telegram's allowed_updates,
      // but we can set up the webhook to receive messages.
    }
    if (secretToken) {
      payload.secret_token = secretToken
    }

    const { outboundFetch } = await import('./outbound/http')
    let response
    try {
      response = await outboundFetch(`${WHAPI_BASE_URL}/channels/webhook`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      })
    } catch {
      await logChannelEvent(admin, {
        businessId,
        channel: connection.channel,
        action: CHANNEL_AUDIT_EVENTS.webhookRegisterFailed,
        actor,
        metadata: { connectionId, reason: 'provider_unreachable' },
      })
      throw new ChannelProvisioningError(
        'Whapi could not be reached for webhook registration.',
        'CHANNEL_WEBHOOK_REGISTER_FAILED',
        422,
      )
    }

    const body = typeof response.body === 'object' && response.body !== null ? (response.body as Record<string, unknown>) : null
    if (!body || body.ok !== true) {
      await logChannelEvent(admin, {
        businessId,
        channel: connection.channel,
        action: CHANNEL_AUDIT_EVENTS.webhookRegisterFailed,
        actor,
        metadata: { connectionId, reason: 'provider_rejected' },
      })
      throw new ChannelProvisioningError(
        'Whapi rejected the webhook registration.',
        'CHANNEL_WEBHOOK_REGISTER_FAILED',
        422,
      )
    }

    await logChannelEvent(admin, {
      businessId,
      channel: connection.channel,
      action: CHANNEL_AUDIT_EVENTS.webhookRegistered,
      actor,
      metadata: { connectionId, webhookUrl },
    })
    return {
      registered: true,
      channel: 'whapi',
      webhookUrl,
      secretConfigured: Boolean(secretToken),
    }
  }

  if (isMetaChannel(connection.channel)) {
    const secretConfigured = Boolean(await getChannelSecret(admin, connectionId))
    const metaAppSecretConfigured =
      connection.channel === 'whatsapp' ? Boolean(await getChannelMetaAppSecret(admin, connectionId)) : undefined
    await logChannelEvent(admin, {
      businessId,
      channel: connection.channel,
      action: CHANNEL_AUDIT_EVENTS.webhookRegistered,
      actor,
      metadata: { connectionId, webhookUrl, mode: 'dashboard_config' },
    })
    return {
      registered: false,
      channel: connection.channel,
      webhookUrl,
      secretConfigured,
      ...(metaAppSecretConfigured === undefined ? {} : { metaAppSecretConfigured }),
      details:
        connection.channel === 'whatsapp'
          ? 'Meta webhooks are app-scoped: configure this URL, use the stored verify token for the GET challenge, and store the separate Meta App Secret for POST signature checks.'
          : 'Meta webhooks are app-scoped: configure this URL and the stored verify token in the Meta developer dashboard app webhook settings.',
    }
  }

  throw new ChannelProvisioningError(
    `Channel "${connection.channel}" has no webhook registration path in this phase.`,
    'CHANNEL_WEBHOOK_REGISTER_UNSUPPORTED',
    422,
  )
}
