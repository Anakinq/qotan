/**
 * Channel connection verification probes (Phase 4.4E).
 *
 * A verify probe proves a stored OUTBOUND credential actually authenticates
 * against the provider BEFORE the connection is marked 'connected'. It is the
 * step that turns "a manager pasted a token" into "this connection can send".
 *
 *   * Telegram    GET /bot<token>/getMe           -> bot id + username
 *   * Meta        GET /v21.0/{accountId}?fields=… -> account id + name
 *                 (WhatsApp phone number id / Instagram user id / Facebook
 *                 page id — all three resolve through the same Graph endpoint)
 *
 * Rules (fail closed):
 *   * no credential configured            -> error (never a wild probe)
 *   * provider rejects the credential     -> error
 *   * external_account_id is set but does
 *     not match the account the credential
 *     actually resolves to                -> error (tenant/account mismatch)
 *
 * Error messages and returned metadata NEVER contain the credential or any
 * provider payload that could embed it.
 */

import { ChannelProvisioningError } from './errors'
import { ChannelOutboundError } from './outbound/errors'
import { outboundFetch } from './outbound/http'
import { TELEGRAM_API_BASE_URL } from './providers/telegram'
import { META_GRAPH_BASE_URL } from './providers/meta/send'
import { WHAPI_BASE_URL } from './providers/meta/whapi'
import type { ChannelType } from './types'

export type MetaChannelType = 'whatsapp' | 'instagram' | 'facebook'

export function isMetaChannel(channel: ChannelType): channel is MetaChannelType {
  return channel === 'whatsapp' || channel === 'instagram' || channel === 'facebook'
}

export interface ConnectionVerification {
  provider: ChannelType
  /** The account id the provider actually reported for the credential. */
  verifiedAccountId: string | null
  /** Safe display label (bot username / account name) — never a secret. */
  label: string | null
  /** True when the connection's external_account_id was checked and matched. */
  accountIdMatched: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isUnauthorizedResponse(status: number, body: unknown): boolean {
  if (status === 401 || status === 403) return true
  const error = isRecord(body) ? (body as Record<string, unknown>).error : null
  return isRecord(error) && (error as Record<string, unknown>).code === 190
}

/** Whapi: prove the access token resolves the configured account/channel id. */
async function verifyWhapi(
  token: string,
  expectedChannelId: string | null,
): Promise<ConnectionVerification> {
  let response
  try {
    const { outboundFetch } = await import('./outbound/http')
    response = await outboundFetch(`${WHAPI_BASE_URL}/channels`, {
      headers: { Authorization: `Bearer ${token.trim()}` },
    })
  } catch (error) {
    if (error instanceof ChannelOutboundError) {
      throw new ChannelProvisioningError(
        'Whapi could not be reached for verification.',
        'CHANNEL_VERIFY_UNAVAILABLE',
        422,
      )
    }
    throw error
  }

  const body = isRecord(response.body) ? response.body : null
  if (!isRecord(body) || !Array.isArray(body.channels)) {
    throw new ChannelProvisioningError('Whapi verification returned no channel data.', 'CHANNEL_VERIFY_FAILED', 422)
  }

  const channels = body.channels as Array<Record<string, unknown>>
  if (channels.length === 0) {
    throw new ChannelProvisioningError('Whapi returned no channels for this token.', 'CHANNEL_VERIFY_FAILED', 422)
  }

  // Use the first channel; if expectedChannelId is provided, find matching one
  let matchedChannel = channels[0] as Record<string, unknown>
  if (expectedChannelId !== null && expectedChannelId.length > 0) {
    const found = channels.find(c => typeof c.id === 'string' && c.id === expectedChannelId)
    if (found) {
      matchedChannel = found
    } else {
      throw new ChannelProvisioningError(
        'The Whapi token does not match the configured channel id.',
        'CHANNEL_VERIFY_MISMATCH',
        422,
      )
    }
  }

  const id = typeof matchedChannel.id === 'string' ? matchedChannel.id : null
  const name = typeof matchedChannel.name === 'string' ? matchedChannel.name : null

  if (!id) {
    throw new ChannelProvisioningError('Whapi verification returned no channel id.', 'CHANNEL_VERIFY_FAILED', 422)
  }

  return {
    provider: 'whapi',
    verifiedAccountId: id,
    label: name,
    accountIdMatched: expectedChannelId !== null && expectedChannelId.length > 0 && expectedChannelId === id,
  }
}

/** Telegram: prove the bot token authenticates and matches the account id. */
async function verifyTelegram(token: string, expectedAccountId: string | null): Promise<ConnectionVerification> {
  let response
  try {
    response = await outboundFetch(`${TELEGRAM_API_BASE_URL}/bot${token.trim()}/getMe`, { method: 'GET' })
  } catch (error) {
    if (error instanceof ChannelOutboundError) {
      throw new ChannelProvisioningError(
        'Telegram could not be reached for verification.',
        'CHANNEL_VERIFY_UNAVAILABLE',
        422,
      )
    }
    throw error
  }

  const body = isRecord(response.body) ? response.body : null
  if (!body || body.ok !== true || !isRecord(body.result)) {
    throw new ChannelProvisioningError('Telegram rejected the bot token.', 'CHANNEL_VERIFY_AUTH', 422)
  }

  const result = body.result as Record<string, unknown>
  const id = typeof result.id === 'number' ? String(result.id) : null
  if (!id) {
    throw new ChannelProvisioningError('Telegram verification returned no bot id.', 'CHANNEL_VERIFY_FAILED', 422)
  }

  if (expectedAccountId !== null && expectedAccountId.length > 0 && expectedAccountId !== id) {
    throw new ChannelProvisioningError(
      'The bot token does not match the configured Telegram account.',
      'CHANNEL_VERIFY_MISMATCH',
      422,
    )
  }

  const username = typeof result.username === 'string' ? result.username : null
  const firstName = typeof result.first_name === 'string' ? result.first_name : null
  return {
    provider: 'telegram',
    verifiedAccountId: id,
    label: username ?? firstName,
    accountIdMatched: expectedAccountId !== null && expectedAccountId.length > 0 && expectedAccountId === id,
  }
}

/** Meta: prove the access token resolves the configured account id. */
async function verifyMeta(
  channel: MetaChannelType,
  token: string,
  accountId: string,
): Promise<ConnectionVerification> {
  const url = `${META_GRAPH_BASE_URL}/${encodeURIComponent(accountId)}?fields=id,name,display_phone_number,username`
  let response
  try {
    response = await outboundFetch(url, {
      headers: { Authorization: `Bearer ${token.trim()}` },
    })
  } catch (error) {
    if (error instanceof ChannelOutboundError) {
      throw new ChannelProvisioningError(
        'The Meta Graph API could not be reached for verification.',
        'CHANNEL_VERIFY_UNAVAILABLE',
        422,
      )
    }
    throw error
  }

  const body = isRecord(response.body) ? response.body : null
  if (isUnauthorizedResponse(response.status, body)) {
    throw new ChannelProvisioningError('Meta rejected the access token.', 'CHANNEL_VERIFY_AUTH', 422)
  }
  if (!isRecord(body) || typeof (body as Record<string, unknown>).error !== 'undefined') {
    throw new ChannelProvisioningError('Meta verification returned no account data.', 'CHANNEL_VERIFY_FAILED', 422)
  }

  const data = body as Record<string, unknown>
  const id = typeof data.id === 'string' ? data.id : null
  if (!id || id !== accountId) {
    throw new ChannelProvisioningError(
      'The access token does not match the configured account.',
      'CHANNEL_VERIFY_MISMATCH',
      422,
    )
  }

  const label =
    (typeof data.name === 'string' && data.name ? data.name : null) ??
    (typeof data.display_phone_number === 'string' && data.display_phone_number ? data.display_phone_number : null) ??
    (typeof data.username === 'string' && data.username ? data.username : null)

  return { provider: channel, verifiedAccountId: id, label, accountIdMatched: true }
}

/**
 * Verify a connection's OUTBOUND credential against the provider. Throws
 * ChannelProvisioningError on any failure (fail closed). Never returns or logs
 * the credential.
 */
export async function verifyConnectionCredentials(
  channel: ChannelType,
  token: string | null,
  externalAccountId: string | null,
): Promise<ConnectionVerification> {
  if (!token || token.trim().length === 0) {
    throw new ChannelProvisioningError(
      'No outbound credential is configured for verification.',
      'CHANNEL_VERIFY_CREDENTIAL_MISSING',
      422,
    )
  }

  if (channel === 'telegram') {
    return verifyTelegram(token, externalAccountId)
  }

  if (isMetaChannel(channel)) {
    if (!externalAccountId || externalAccountId.trim().length === 0) {
      throw new ChannelProvisioningError(
        'externalAccountId is required to verify this channel.',
        'CHANNEL_VERIFY_ACCOUNT_REQUIRED',
        422,
      )
    }
    return verifyMeta(channel, token, externalAccountId)
  }

  if (channel === 'whapi') {
    return verifyWhapi(token, externalAccountId)
  }

  throw new ChannelProvisioningError(
    `Channel "${channel}" has no verification probe in this phase.`,
    'CHANNEL_VERIFY_UNSUPPORTED',
    422,
  )
}
