/**
 * Shared Meta Graph API outbound sender (Phase 4.4D).
 *
 * WhatsApp, Instagram and Facebook all deliver text through the same Meta
 * Graph API shape: `POST /v21.0/{account-id}/{path}` with a Bearer user access
 * token. This module is the single client; each adapter supplies its own
 * account id (WhatsApp phone number id / IG user id / page id, read from the
 * server-controlled metadata the outbound bridge passes) and payload.
 *
 * Error classification is deterministic:
 *   * 190 (invalid OAuth token) and 401/403             -> permanent, auth
 *   * 131026 / 131030 / 1829108 (invalid recipient)     -> permanent
 *   * 4 / 80007 / 130429 and 429                        -> retryable, rate limit
 *   * 1 / 2 and 5xx                                     -> retryable, unavailable
 *   * everything else                                   -> permanent
 *
 * A 2xx response means the provider accepted the message: we treat it as sent
 * and never retry, even when the body is unparseable (at-least-once model).
 * No payload, account id or token ever appears in an error message.
 */

import type { OutboundMessage, SendResult } from '@/lib/channels/types'

import { ChannelOutboundError } from '@/lib/channels/outbound/errors'
import { classifyOutboundHttpStatus, isOutboundSuccess, outboundFetch } from '@/lib/channels/outbound/http'

export const META_GRAPH_VERSION = 'v21.0'
export const META_GRAPH_BASE_URL = `https://graph.facebook.com/${META_GRAPH_VERSION}`

/**
 * The server-controlled sender account id (WhatsApp phone number id / IG user
 * id / page id) carried in message.metadata.outbound.accountId by the outbound
 * bridge. The AI never supplies it.
 */
export function readMetaAccountId(message: OutboundMessage): string | null {
  const outbound = message.metadata?.outbound as { accountId?: unknown } | undefined
  const accountId = outbound?.accountId
  return typeof accountId === 'string' && accountId.length > 0 ? accountId : null
}

/** Extract the provider message id from a successful Meta response body. */
function extractMessageId(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null
  const record = body as Record<string, unknown>
  if (typeof record.message_id === 'string' && record.message_id.length > 0) return record.message_id
  const messages = record.messages
  if (Array.isArray(messages) && typeof messages[0]?.id === 'string') return messages[0].id
  return null
}

/** Classify a Meta error body into a typed outbound failure. */
export function classifyMetaSendError(status: number, body: unknown): ChannelOutboundError {
  const error =
    typeof body === 'object' && body !== null ? (body as Record<string, unknown>).error : null
  const code = typeof error === 'object' && error !== null ? (error as Record<string, unknown>).code : null
  const subcode =
    typeof error === 'object' && error !== null ? (error as Record<string, unknown>).error_subcode : null

  if (code === 190 || status === 401 || status === 403) {
    return new ChannelOutboundError('Meta rejected the outbound access token.', {
      code: 'OUTBOUND_AUTH',
      retryable: false,
      statusCode: status,
    })
  }
  if (subcode === 131026 || code === 131030 || subcode === 1829108) {
    return new ChannelOutboundError('The provider rejected the recipient.', {
      code: 'OUTBOUND_INVALID_RECIPIENT',
      retryable: false,
      statusCode: status,
    })
  }
  if (code === 4 || code === 80007 || code === 130429 || status === 429) {
    return new ChannelOutboundError('Meta rate limited the outbound request.', {
      code: 'OUTBOUND_RATE_LIMITED',
      retryable: true,
      statusCode: status,
    })
  }
  if (code === 1 || code === 2 || status >= 500) {
    return new ChannelOutboundError('Meta service is temporarily unavailable.', {
      code: 'OUTBOUND_UNAVAILABLE',
      retryable: true,
      statusCode: status,
    })
  }
  return classifyOutboundHttpStatus(status)
}

export interface SendMetaMessageInput {
  token: string
  accountId: string
  /** Graph path relative to the account id, e.g. "messages". */
  path: string
  payload: unknown
}

/** Send one message through the Meta Graph API. Throws ChannelOutboundError. */
export async function sendMetaTextMessage(input: SendMetaMessageInput): Promise<SendResult> {
  const response = await outboundFetch(`${META_GRAPH_BASE_URL}/${input.accountId}/${input.path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input.payload),
  })

  if (isOutboundSuccess(response.status)) {
    return { ok: true, providerMessageId: extractMessageId(response.body) }
  }
  throw classifyMetaSendError(response.status, response.body)
}
