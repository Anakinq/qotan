import { describe, expect, it } from 'vitest'

import type { InboxDeliveryStatus } from './inbox'

function mapDeliveryStatus(status: unknown): InboxDeliveryStatus | null {
  if (status === 'queued' || status === 'processing') return 'pending'
  if (status === 'sent') return 'sent'
  if (status === 'failed') return 'failed'
  return null
}

function safeDeliveryError(lastError: unknown): string | null {
  if (lastError && typeof lastError === 'object' && 'message' in lastError) {
    const message = (lastError as { message: unknown }).message
    return typeof message === 'string' && message.length > 0 ? message : null
  }
  return null
}

function safeDeliveryErrorCode(lastError: unknown): string | null {
  if (lastError && typeof lastError === 'object' && 'code' in lastError) {
    const code = (lastError as { code: unknown }).code
    return typeof code === 'string' && code.length > 0 ? code : null
  }
  return null
}

function safeDeliveryRetryable(lastError: unknown): boolean | null {
  if (lastError && typeof lastError === 'object' && 'retryable' in lastError) {
    const retryable = (lastError as { retryable: unknown }).retryable
    return typeof retryable === 'boolean' ? retryable : null
  }
  return null
}

describe('Inbox terminal failure visibility helpers', () => {
  it('extracts error code from last_error JSONB', () => {
    const lastError = { code: 'OUTBOUND_AUTH', message: 'Auth failed', retryable: false, attempt: 1 }
    expect(safeDeliveryErrorCode(lastError)).toBe('OUTBOUND_AUTH')
  })

  it('extracts retryable flag from last_error JSONB', () => {
    const retryableError = { code: 'OUTBOUND_RATE_LIMITED', message: 'Rate limited', retryable: true, attempt: 1 }
    expect(safeDeliveryRetryable(retryableError)).toBe(true)

    const permanentError = { code: 'OUTBOUND_AUTH', message: 'Auth failed', retryable: false, attempt: 3 }
    expect(safeDeliveryRetryable(permanentError)).toBe(false)
  })

  it('extracts safe error message', () => {
    const lastError = { code: 'OUTBOUND_EXHAUSTED', message: 'Maximum delivery attempts exceeded.', retryable: false, attempt: 3 }
    expect(safeDeliveryError(lastError)).toBe('Maximum delivery attempts exceeded.')
  })

  it('returns null for missing last_error', () => {
    expect(safeDeliveryErrorCode(null)).toBeNull()
    expect(safeDeliveryRetryable(null)).toBeNull()
    expect(safeDeliveryError(null)).toBeNull()
  })

  it('returns null for malformed last_error', () => {
    expect(safeDeliveryErrorCode({ code: 123 })).toBeNull()
    expect(safeDeliveryRetryable({ retryable: 'yes' })).toBeNull()
    expect(safeDeliveryError({ message: '' })).toBeNull()
  })

  it('mapDeliveryStatus maps correctly', () => {
    expect(mapDeliveryStatus('queued')).toBe('pending')
    expect(mapDeliveryStatus('processing')).toBe('pending')
    expect(mapDeliveryStatus('sent')).toBe('sent')
    expect(mapDeliveryStatus('failed')).toBe('failed')
    expect(mapDeliveryStatus('unknown')).toBeNull()
  })

  it('exhausted failure surfaces as failed with retryable=false', () => {
    const lastError = { code: 'OUTBOUND_EXHAUSTED', message: 'Maximum delivery attempts exceeded.', retryable: false, attempt: 3 }
    expect(mapDeliveryStatus('failed')).toBe('failed')
    expect(safeDeliveryErrorCode(lastError)).toBe('OUTBOUND_EXHAUSTED')
    expect(safeDeliveryRetryable(lastError)).toBe(false)
    expect(safeDeliveryError(lastError)).toBe('Maximum delivery attempts exceeded.')
  })

  it('transient failure surfaces as failed with retryable=true', () => {
    const lastError = { code: 'OUTBOUND_UNAVAILABLE', message: 'Provider service is unavailable.', retryable: true, attempt: 1 }
    expect(mapDeliveryStatus('failed')).toBe('failed')
    expect(safeDeliveryErrorCode(lastError)).toBe('OUTBOUND_UNAVAILABLE')
    expect(safeDeliveryRetryable(lastError)).toBe(true)
  })
})
