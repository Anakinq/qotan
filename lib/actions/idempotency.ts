/**
 * Deterministic action identity for idempotency.
 *
 * The same (business, conversation, action, normalized parameters) always maps
 * to the same idempotency key, so a duplicated request with identical intent
 * can be detected and replayed instead of executed twice. Timestamps are never
 * part of the identity.
 */

import { createHash } from 'node:crypto'

/** Stable, key-order-independent JSON serialization. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const entries = Object.keys(value as Record<string, unknown>)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`)
  return `{${entries.join(',')}}`
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex')
}

/** Hash of the normalized action parameters (used for change-detection). */
export function hashParameters(parameters: unknown): string {
  return sha256Hex(canonicalJson(parameters))
}

export interface IdempotencyKeyInput {
  businessId: string
  conversationId: string
  action: string
  parameters: unknown
}

/** The canonical idempotency key for a proposed/executed action. */
export function buildIdempotencyKey(input: IdempotencyKeyInput): string {
  return sha256Hex(
    [input.businessId, input.conversationId, input.action, hashParameters(input.parameters)].join('|'),
  )
}
