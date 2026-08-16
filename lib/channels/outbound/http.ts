/**
 * Outbound HTTP transport (Phase 4.4D).
 *
 * A tiny, timeout-bounded fetch wrapper shared by the live provider adapters
 * (Telegram, WhatsApp, Instagram, Facebook). It classifies transport-level
 * failures (timeout, network) as retryable and hands HTTP status classification
 * to the provider adapters, which know their own body shapes. No provider
 * payload, recipient id or secret is ever placed in an error message.
 */

import { ChannelOutboundError } from './errors'

export const OUTBOUND_HTTP_TIMEOUT_MS = 15_000

export interface OutboundHttpResponse {
  status: number
  ok: boolean
  /** Best-effort parsed JSON body, or null when absent/unparseable. */
  body: unknown
}

/** Minimal fetch init shape used by the provider adapters. */
export interface OutboundHttpInit {
  method?: string
  headers?: Record<string, string>
  body?: string
}

/**
 * POST/PUT helper with a hard abort timeout. Network errors and timeouts are
 * deterministic retryable failures — they say nothing about whether the
 * provider received the message.
 */
export async function outboundFetch(
  url: string,
  init: OutboundHttpInit,
  timeoutMs: number = OUTBOUND_HTTP_TIMEOUT_MS,
): Promise<OutboundHttpResponse> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    let response: Response
    try {
      response = await fetch(url, { ...init, signal: controller.signal })
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new ChannelOutboundError('Provider request timed out.', { code: 'OUTBOUND_TIMEOUT', retryable: true })
      }
      throw new ChannelOutboundError('Provider request failed.', { code: 'OUTBOUND_NETWORK', retryable: true })
    }

    const rawText = await response.text()
    let body: unknown = null
    if (rawText) {
      try {
        body = JSON.parse(rawText)
      } catch {
        body = null
      }
    }

    return { status: response.status, ok: response.ok, body }
  } finally {
    clearTimeout(timer)
  }
}

/** 2xx means the provider accepted the message — treat as sent. */
export function isOutboundSuccess(status: number): boolean {
  return status >= 200 && status < 300
}

/**
 * Classify an HTTP status into a typed outbound failure. 4xx (other than the
 * retryable 429) are configuration/recipient problems — permanent. 5xx and 429
 * are retryable. Providers with richer body semantics refine this by inspecting
 * their own body before (or after) calling here.
 */
export function classifyOutboundHttpStatus(status: number): ChannelOutboundError {
  if (status === 401 || status === 403) {
    return new ChannelOutboundError('Provider rejected the outbound credentials.', {
      code: 'OUTBOUND_AUTH',
      retryable: false,
      statusCode: status,
    })
  }
  if (status === 404) {
    return new ChannelOutboundError('Provider endpoint or recipient was not found.', {
      code: 'OUTBOUND_NOT_FOUND',
      retryable: false,
      statusCode: status,
    })
  }
  if (status === 429) {
    return new ChannelOutboundError('Provider rate limited the outbound request.', {
      code: 'OUTBOUND_RATE_LIMITED',
      retryable: true,
      statusCode: status,
    })
  }
  if (status >= 500) {
    return new ChannelOutboundError('Provider service is unavailable.', {
      code: 'OUTBOUND_UNAVAILABLE',
      retryable: true,
      statusCode: status,
    })
  }
  return new ChannelOutboundError('Provider rejected the outbound request.', {
    code: 'OUTBOUND_INVALID_REQUEST',
    retryable: false,
    statusCode: status,
  })
}
