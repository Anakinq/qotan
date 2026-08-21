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
  /** Raw response headers (lowercased keys). */
  headers: Record<string, string>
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

    const headers: Record<string, string> = {}
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value
    })

    return { status: response.status, ok: response.ok, body, headers }
  } finally {
    clearTimeout(timer)
  }
}

/** 2xx means the provider accepted the message — treat as sent. */
export function isOutboundSuccess(status: number): boolean {
  return status >= 200 && status < 300
}

/**
 * Parse a Retry-After header value into seconds. Accepts both integer seconds
 * and HTTP-date formats. Returns undefined when the header is absent or
 * unparseable. Floors to a minimum of 1 second.
 */
export function parseRetryAfter(value: string | null | undefined): number | undefined {
  if (!value) return undefined
  const trimmed = value.trim()
  if (trimmed.length === 0) return undefined

  const asInt = Number(trimmed)
  if (Number.isFinite(asInt) && asInt >= 0) {
    return Math.max(1, Math.ceil(asInt))
  }

  try {
    const date = new Date(trimmed)
    if (Number.isNaN(date.getTime())) return undefined
    const seconds = Math.ceil((date.getTime() - Date.now()) / 1000)
    return Math.max(1, seconds)
  } catch {
    return undefined
  }
}

/**
 * Classify an HTTP status into a typed outbound failure. 4xx (other than the
 * retryable 429) are configuration/recipient problems — permanent. 5xx and 429
 * are retryable. Providers with richer body semantics refine this by inspecting
 * their own body before (or after) calling here.
 */
export function classifyOutboundHttpStatus(
  status: number,
  retryAfterSeconds?: number,
): ChannelOutboundError {
  if (status === 401 || status === 403) {
    return ChannelOutboundError.auth('Provider rejected the outbound credentials.')
  }
  if (status === 404) {
    return ChannelOutboundError.invalidRecipient('Provider endpoint or recipient was not found.')
  }
  if (status === 429) {
    return ChannelOutboundError.rateLimited('Provider rate limited the outbound request.', status, retryAfterSeconds)
  }
  if (status >= 500) {
    return ChannelOutboundError.unavailable('Provider service is unavailable.')
  }
  return ChannelOutboundError.fromCode('OUTBOUND_INVALID_REQUEST', 'Provider rejected the outbound request.', status)
}
