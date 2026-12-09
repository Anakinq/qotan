/**
 * Channel secret handling (Phase 4.4A).
 *
 * Secrets ALWAYS live in Supabase Vault. The server writes them through the
 * public.create_secret RPC (migration 003) and binds the resulting secret id to
 * the channel_connection.webhook_secret_id reference. The only read path is the
 * public.get_channel_secret(p_connection_id) RPC (migration 009), which is
 * security-definer and granted to the service role alone — business sessions
 * can never resolve a secret. Secret material never appears in any channel
 * payload, audit event, or connection row.
 */

import { logger } from '@/lib/logger'

import { ChannelSecretError } from './errors'
import type { ChannelDb } from './types'

export function channelSecretName(connectionId: string): string {
  return `channel_connection:${connectionId}`
}

/**
 * Write a secret to Vault and return its secret id. The secret is keyed to the
 * connection so it can be rotated/replaced without touching the connection row.
 */
export async function writeChannelSecret(admin: ChannelDb, connectionId: string, secret: string): Promise<string> {
  const { data, error } = await admin.rpc('create_secret', {
    secret,
    name: channelSecretName(connectionId),
  })

  if (error) {
    logger.error('Channel secret write failed', { connectionId, error: error.message })
    throw new ChannelSecretError('Unable to store channel secret.')
  }

  return data as string
}

/** Bind (or clear, with null) a connection's Vault secret reference. */
export async function bindChannelSecret(
  admin: ChannelDb,
  connectionId: string,
  secretId: string | null,
): Promise<void> {
  const { error } = await admin
    .from('channel_connections')
    .update({ webhook_secret_id: secretId })
    .eq('id', connectionId)

  if (error) {
    logger.error('Channel secret bind failed', { connectionId, error: error.message })
    throw new ChannelSecretError('Unable to bind channel secret.')
  }
}

/**
 * Read a connection's decrypted webhook secret. Returns null when no secret is
 * configured. Never log the returned value.
 */
export async function getChannelSecret(admin: ChannelDb, connectionId: string): Promise<string | null> {
  const { data, error } = await admin.rpc('get_channel_secret', { p_connection_id: connectionId })

  if (error) {
    logger.error('Channel secret read failed', { connectionId, error: error.message })
    throw new ChannelSecretError('Unable to read channel secret.')
  }

  return (data as string | null) ?? null
}

export function channelMetaAppSecretName(connectionId: string): string {
  return `channel_connection_meta_app:${connectionId}`
}

/** Write the Meta App Secret to its own Vault slot, separate from the GET verify token. */
export async function writeChannelMetaAppSecret(admin: ChannelDb, connectionId: string, secret: string): Promise<string> {
  const { data, error } = await admin.rpc('create_secret', {
    secret,
    name: channelMetaAppSecretName(connectionId),
  })

  if (error) {
    logger.error('Channel Meta App Secret write failed', { connectionId, error: error.message })
    throw new ChannelSecretError('Unable to store channel Meta App Secret.')
  }

  return data as string
}

/** Bind the Meta App Secret's Vault reference to a connection. */
export async function bindChannelMetaAppSecret(
  admin: ChannelDb,
  connectionId: string,
  secretId: string | null,
): Promise<void> {
  const { error } = await admin
    .from('channel_connections')
    .update({ meta_app_secret_id: secretId })
    .eq('id', connectionId)

  if (error) {
    logger.error('Channel Meta App Secret bind failed', { connectionId, error: error.message })
    throw new ChannelSecretError('Unable to bind channel Meta App Secret.')
  }
}

/** Read the decrypted Meta App Secret; this is never returned to a client or logged. */
export async function getChannelMetaAppSecret(admin: ChannelDb, connectionId: string): Promise<string | null> {
  const { data, error } = await admin.rpc('get_channel_meta_app_secret', { p_connection_id: connectionId })

  if (error) {
    logger.error('Channel Meta App Secret read failed', { connectionId, error: error.message })
    throw new ChannelSecretError('Unable to read channel Meta App Secret.')
  }

  return (data as string | null) ?? null
}

/**
 * The Vault secret-name prefix for a connection's OUTBOUND credential (Phase
 * 4.4D). Separate from the inbound webhook secret so the two rotate
 * independently.
 */
export function channelOutboundSecretName(connectionId: string): string {
  return `channel_connection_outbound:${connectionId}`
}

/**
 * Write an outbound credential to Vault and return its secret id, keyed to the
 * connection so it can be rotated without touching the connection row.
 */
export async function writeChannelOutboundSecret(admin: ChannelDb, connectionId: string, secret: string): Promise<string> {
  const { data, error } = await admin.rpc('create_secret', {
    secret,
    name: channelOutboundSecretName(connectionId),
  })

  if (error) {
    logger.error('Channel outbound secret write failed', { connectionId, error: error.message })
    throw new ChannelSecretError('Unable to store channel outbound secret.')
  }

  return data as string
}

/** Bind (or clear, with null) a connection's Vault outbound secret reference. */
export async function bindChannelOutboundSecret(
  admin: ChannelDb,
  connectionId: string,
  secretId: string | null,
): Promise<void> {
  const { error } = await admin
    .from('channel_connections')
    .update({ outbound_secret_id: secretId })
    .eq('id', connectionId)

  if (error) {
    logger.error('Channel outbound secret bind failed', { connectionId, error: error.message })
    throw new ChannelSecretError('Unable to bind channel outbound secret.')
  }
}

/**
 * Read a connection's decrypted OUTBOUND credential (bot token for Telegram;
 * page/IG user access token for Meta channels). Returns null when none is
 * configured. Never log the returned value.
 */
export async function getChannelOutboundSecret(admin: ChannelDb, connectionId: string): Promise<string | null> {
  const { data, error } = await admin.rpc('get_channel_outbound_secret', { p_connection_id: connectionId })

  if (error) {
    logger.error('Channel outbound secret read failed', { connectionId, error: error.message })
    throw new ChannelSecretError('Unable to read channel outbound secret.')
  }

  return (data as string | null) ?? null
}
