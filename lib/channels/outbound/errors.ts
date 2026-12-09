/**
 * Channel outbound errors (Phase 4.4D).
 *
 * The outbound worker classifies every delivery failure into a typed
 * ChannelOutboundError carrying an explicit `retryable` flag. Only retryable
 * failures re-enter the queue; everything else is permanent and terminal.
 * Error messages are safe by construction — they never contain provider
 * payloads, recipient ids or secrets.
 */

import { AppError } from '@/lib/errors'

export type OutboundErrorCode =
  | 'OUTBOUND_DELIVERY_FAILED'
  | 'OUTBOUND_AUTH'
  | 'OUTBOUND_RATE_LIMITED'
  | 'OUTBOUND_INVALID_RECIPIENT'
  | 'OUTBOUND_UNAVAILABLE'
  | 'OUTBOUND_TIMEOUT'
  | 'OUTBOUND_NETWORK'
  | 'OUTBOUND_INVALID_REQUEST'
  | 'OUTBOUND_NOT_CONFIGURED'
  | 'CHANNEL_DISABLED'
  | 'CHANNEL_CONNECTION_MISSING'
  | 'CHANNEL_CONNECTION_NOT_FOUND'
  | 'CHANNEL_OUTBOUND_DISABLED'
  | 'IDENTITY_MISSING'
  | 'IDENTITY_MISMATCH'
  | 'ASSISTANT_MESSAGE_MISSING'
  | 'OUTBOUND_UNSUPPORTED'
  | 'OUTBOUND_EXHAUSTED'
  | 'BUSINESS_UNAVAILABLE'

/** Codes that should trigger a retry (transient failures). */
export const RETRYABLE_OUTBOUND_CODES: OutboundErrorCode[] = [
  'OUTBOUND_RATE_LIMITED',
  'OUTBOUND_UNAVAILABLE',
  'OUTBOUND_TIMEOUT',
  'OUTBOUND_NETWORK',
  'BUSINESS_UNAVAILABLE',
]

/** Codes that are permanent and should never retry. */
export const NON_RETRYABLE_OUTBOUND_CODES: OutboundErrorCode[] = [
  'OUTBOUND_AUTH',
  'OUTBOUND_INVALID_RECIPIENT',
  'OUTBOUND_NOT_CONFIGURED',
  'CHANNEL_DISABLED',
  'CHANNEL_CONNECTION_MISSING',
  'CHANNEL_CONNECTION_NOT_FOUND',
  'CHANNEL_OUTBOUND_DISABLED',
  'IDENTITY_MISSING',
  'IDENTITY_MISMATCH',
  'ASSISTANT_MESSAGE_MISSING',
  'OUTBOUND_UNSUPPORTED',
  'OUTBOUND_INVALID_REQUEST',
  'OUTBOUND_EXHAUSTED',
]

export function isRetryableOutboundCode(code: OutboundErrorCode): boolean {
  return RETRYABLE_OUTBOUND_CODES.includes(code)
}

export class ChannelOutboundError extends AppError {
  readonly retryable: boolean
  readonly code: OutboundErrorCode
  readonly retryAfterSeconds?: number

  constructor(
    message: string,
    opts: { code?: OutboundErrorCode; retryable?: boolean; statusCode?: number; retryAfterSeconds?: number } = {},
  ) {
    const code = opts.code ?? 'OUTBOUND_DELIVERY_FAILED'
    const retryable = opts.retryable ?? isRetryableOutboundCode(code)
    super(message, {
      statusCode: opts.statusCode ?? 502,
      code,
    })
    this.name = 'ChannelOutboundError'
    this.retryable = retryable
    this.code = code
    this.retryAfterSeconds = opts.retryAfterSeconds
  }

  static fromCode(code: OutboundErrorCode, message: string, statusCode?: number): ChannelOutboundError {
    return new ChannelOutboundError(message, { code, statusCode })
  }

  static auth(message = 'Provider rejected the outbound credentials.'): ChannelOutboundError {
    return ChannelOutboundError.fromCode('OUTBOUND_AUTH', message, 401)
  }

  static rateLimited(
    message = 'Provider rate limited the outbound request.',
    statusCode = 429,
    retryAfterSeconds?: number,
  ): ChannelOutboundError {
    return new ChannelOutboundError(message, { code: 'OUTBOUND_RATE_LIMITED', statusCode, retryAfterSeconds })
  }

  static invalidRecipient(message = 'Provider rejected the recipient.'): ChannelOutboundError {
    return ChannelOutboundError.fromCode('OUTBOUND_INVALID_RECIPIENT', message, 400)
  }

  static unavailable(message = 'Provider service is unavailable.'): ChannelOutboundError {
    return ChannelOutboundError.fromCode('OUTBOUND_UNAVAILABLE', message, 503)
  }

  static timeout(message = 'Provider request timed out.'): ChannelOutboundError {
    return ChannelOutboundError.fromCode('OUTBOUND_TIMEOUT', message, 504)
  }

  static network(message = 'Provider request failed.'): ChannelOutboundError {
    return ChannelOutboundError.fromCode('OUTBOUND_NETWORK', message, 502)
  }

  static notConfigured(message = 'Outbound credential is not configured.'): ChannelOutboundError {
    return ChannelOutboundError.fromCode('OUTBOUND_NOT_CONFIGURED', message, 500)
  }

  static exhausted(message = 'Maximum delivery attempts exceeded.'): ChannelOutboundError {
    return ChannelOutboundError.fromCode('OUTBOUND_EXHAUSTED', message, 500)
  }
}
