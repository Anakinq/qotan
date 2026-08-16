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

export class ChannelOutboundError extends AppError {
  readonly retryable: boolean

  constructor(
    message: string,
    opts: { code?: string; retryable?: boolean; statusCode?: number } = {},
  ) {
    super(message, {
      statusCode: opts.statusCode ?? 502,
      code: opts.code ?? 'OUTBOUND_DELIVERY_FAILED',
    })
    this.name = 'ChannelOutboundError'
    this.retryable = opts.retryable ?? false
  }
}
