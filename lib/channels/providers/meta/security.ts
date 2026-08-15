/**
 * Shared Meta (WhatsApp / Instagram / Facebook) webhook security.
 *
 * All three channels are delivered through the same Meta webhook plumbing:
 *
 *   * POST bodies are signed with `X-Hub-Signature-256: sha256=<hex>`, an
 *     HMAC-SHA256 over the exact raw body keyed with the app secret.
 *   * GET verification challenges echo `hub.challenge` when
 *     `hub.mode === subscribe` and `hub.verify_token` matches the configured
 *     verify token.
 *
 * The verify token / app secret is stored per-connection in Supabase Vault.
 * Signature checks fail closed; a rejected request never resolves an identity,
 * persists a message, or reaches the AI service.
 *
 * Tenant note: the Meta app secret can be shared by several businesses (one
 * Meta app). The signature proves the payload came from Meta for THAT app —
 * it does not by itself choose the tenant. The webhook URL carries the
 * business/connection selector and, when the connection has an
 * external_account_id configured (WhatsApp phone number id / Meta page id),
 * the payload's own account id is cross-checked against it so a payload for
 * another business's number/page is rejected.
 */

import type { ChannelConnectionLike, ChannelType, WebhookPayload } from '@/lib/channels/types'
import { constantTimeEqual, verifyHmacSha256Signature } from '../security'

export const META_CHANNELS: readonly ChannelType[] = ['whatsapp', 'instagram', 'facebook']

/** The header Meta signs every webhook POST with. */
export const META_SIGNATURE_HEADER = 'x-hub-signature-256'

export function isMetaChannel(channel: string): channel is (typeof META_CHANNELS)[number] {
  return (META_CHANNELS as readonly string[]).includes(channel)
}

/**
 * Verify a Meta webhook POST. `secret` is the connection's app secret from
 * Vault and `signatureHeader` is the X-Hub-Signature-256 value. Fails closed
 * when no secret is configured or the signature is absent or wrong.
 */
export function verifyMetaWebhookSignature(secret: string | null, signatureHeader: string | null, rawBody: string): boolean {
  if (!secret) {
    return false
  }
  return verifyHmacSha256Signature(secret, signatureHeader, rawBody)
}

/**
 * Echo a Meta verification challenge, or return null when verification fails.
 */
export function verifyHubChallenge(searchParams: URLSearchParams, secret: string | null): string | null {
  if (!secret) {
    return null
  }
  if (searchParams.get('hub.mode') !== 'subscribe') {
    return null
  }
  const verifyToken = searchParams.get('hub.verify_token')
  const challenge = searchParams.get('hub.challenge')
  if (!verifyToken || !challenge) {
    return null
  }
  if (!constantTimeEqual(verifyToken, secret)) {
    return null
  }
  return challenge
}

/** The WhatsApp phone number id declared by the payload, if any. */
export function whatsAppPhoneNumberId(payload: WebhookPayload): string | null {
  const body = payload.body
  if (typeof body !== 'object' || body === null) return null
  const entries = (body as Record<string, unknown>).entry
  if (!Array.isArray(entries)) return null
  for (const entry of entries) {
    if (typeof entry !== 'object' || entry === null) continue
    const changes = (entry as Record<string, unknown>).changes
    if (!Array.isArray(changes)) continue
    for (const change of changes) {
      if (typeof change !== 'object' || change === null) continue
      const value = (change as Record<string, unknown>).value
      if (typeof value !== 'object' || value === null) continue
      const metadata = (value as Record<string, unknown>).metadata
      if (typeof metadata === 'object' && metadata !== null) {
        const id = (metadata as Record<string, unknown>).phone_number_id
        if (typeof id === 'string' && id.length > 0) return id
      }
    }
  }
  return null
}

/**
 * The Meta account/page id declared by an Instagram or Facebook payload, if
 * any. Instagram carries the real page id in
 * entry.changes[].value.metadata.page_id; Facebook Messenger carries it as
 * entry.id. metadata.page_id takes precedence because an Instagram entry.id is
 * just an opaque entry identifier.
 */
export function metaPageId(payload: WebhookPayload): string | null {
  const body = payload.body
  if (typeof body !== 'object' || body === null) return null
  const entries = (body as Record<string, unknown>).entry
  if (!Array.isArray(entries)) return null
  for (const entry of entries) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>

    const changes = record.changes
    if (Array.isArray(changes)) {
      for (const change of changes) {
        if (typeof change !== 'object' || change === null) continue
        const value = (change as Record<string, unknown>).value
        if (typeof value !== 'object' || value === null) continue
        const metadata = (value as Record<string, unknown>).metadata
        if (typeof metadata === 'object' && metadata !== null) {
          const pageId = (metadata as Record<string, unknown>).page_id
          if (typeof pageId === 'string' && pageId.length > 0) return pageId
        }
      }
    }

    const entryId = record.id
    if (typeof entryId === 'string' && entryId.length > 0) return entryId
  }
  return null
}

/**
 * Cross-check a Meta payload's declared account id against the connection's
 * configured external_account_id. Returns an error message when they conflict,
 * or null when the payload is acceptable. The check only runs when the
 * connection has an external_account_id configured — businesses that never set
 * one rely on URL routing + signature alone.
 */
export function metaPayloadConnectionMismatch(
  channel: ChannelType,
  payload: WebhookPayload,
  connection: ChannelConnectionLike,
): string | null {
  const externalAccountId = connection.externalAccountId
  if (!externalAccountId) {
    return null
  }

  const declaredId = channel === 'whatsapp' ? whatsAppPhoneNumberId(payload) : metaPageId(payload)
  if (!declaredId) {
    return null
  }

  if (declaredId !== externalAccountId) {
    return `${channel} payload declares account "${declaredId}" but this connection is "${externalAccountId}".`
  }

  return null
}
