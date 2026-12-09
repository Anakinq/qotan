/**
 * Shared webhook security utilities (Phase 4.4B).
 *
 * Every provider webhook that supports signatures or shared secrets goes
 * through these helpers so the comparison logic lives in exactly one place:
 *
 *   * constantTimeEqual          token/verify-token comparison (hash-then-compare)
 *   * hmacSha256Hex / verifyHmacSha256Signature
 *                                Meta-style `sha256=<hex>` HMAC signature checks
 *   * readWebhookPayload         single read of the raw request body (size-limited)
 *
 * Nothing here ever logs the secret, the signature, or the raw payload.
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import { MAX_WEBHOOK_BODY_BYTES } from '@/lib/channels/constants'
import { ChannelInputError } from '@/lib/channels/errors'
import type { WebhookPayload } from '@/lib/channels/types'

/**
 * Constant-time string comparison. Both sides are hashed first so the two
 * digests always have equal length (timingSafeEqual requires it), which also
 * avoids leaking the length of the compared secret.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const aHash = createHash('sha256').update(a).digest()
  const bHash = createHash('sha256').update(b).digest()
  return timingSafeEqual(aHash, bHash)
}

export function hmacSha256Hex(secret: string, data: string): string {
  return createHmac('sha256', secret).update(data).digest('hex')
}

/**
 * Verify a `sha256=<hex>` HMAC signature (the Meta webhook scheme) over the
 * exact raw body. Fails closed on a missing/malformed signature or on any
 * length mismatch.
 */
export function verifyHmacSha256Signature(secret: string, signature: string | null, rawBody: string): boolean {
  if (!signature) {
    return false
  }
  const separator = signature.indexOf('=')
  if (separator < 1) {
    return false
  }
  const scheme = signature.slice(0, separator)
  const provided = signature.slice(separator + 1)
  if (scheme.toLowerCase() !== 'sha256') {
    return false
  }
  const expected = hmacSha256Hex(secret, rawBody)
  if (provided.length !== expected.length || !/^[0-9a-f]+$/i.test(provided)) {
    return false
  }
  return timingSafeEqual(Buffer.from(provided, 'hex'), Buffer.from(expected, 'hex'))
}

/**
 * Read the raw request body once (signature verification needs the exact
 * bytes), bounded by MAX_WEBHOOK_BODY_BYTES. Throws ChannelInputError when the
 * body is too large or not valid JSON — provider payloads are untrusted input.
 */
export async function readWebhookPayload(request: Request): Promise<WebhookPayload> {
  const rawText = await request.text()

  if (Buffer.byteLength(rawText, 'utf8') > MAX_WEBHOOK_BODY_BYTES) {
    throw new ChannelInputError('Webhook payload exceeds the maximum allowed size.')
  }

  let body: unknown
  if (rawText.trim().length === 0) {
    body = {}
  } else {
    try {
      body = JSON.parse(rawText)
    } catch {
      throw new ChannelInputError('Webhook payload is not valid JSON.')
    }
  }

  return {
    rawText,
    body,
    contentType: request.headers.get('content-type'),
  }
}
