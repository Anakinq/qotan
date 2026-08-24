/**
 * Response validation & error mapping.
 *
 * Model output is untrusted: it is normalized into a typed representation
 * before it is allowed back into the application, and provider failures are
 * mapped to safe, user-facing errors that never leak provider internals.
 */

import { AiProviderError } from '@/lib/ai/types'

export interface NormalizedAgentResponse {
  text: string
  model: string
  usage: { promptTokens?: number; completionTokens?: number; totalTokens?: number } | null
  latencyMs: number
}

export function normalizeProviderText(raw: string | null | undefined): string {
  return (raw ?? '').trim()
}

export function normalizeProviderResult(input: {
  text: string
  model: string
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number } | null
  latencyMs: number
  maxTokens: number
}): NormalizedAgentResponse {
  const text = normalizeProviderText(input.text)

  if (text.length === 0) {
    throw new AiProviderError('invalid_request', 'The AI provider returned an empty response')
  }

  if (text.length > input.maxTokens * 8 + 4000) {
    throw new AiProviderError('invalid_request', 'The AI provider returned an unexpectedly large response')
  }

  return {
    text,
    model: input.model,
    usage: input.usage ?? null,
    latencyMs: input.latencyMs,
  }
}

export interface SafeAiError {
  status: number
  code: string
  message: string
  retryAfterSeconds?: number
}

/**
 * Map any provider failure to a safe user-facing error. Never forwards raw
 * provider messages (they may embed request details or hint at secrets).
 */
export function mapProviderErrorToUserMessage(error: unknown): SafeAiError {
  if (error instanceof AiProviderError) {
    switch (error.code) {
      case 'configuration':
        return {
          status: 503,
          code: 'AI_NOT_CONFIGURED',
          message: 'The AI agent is not configured. Ask a workspace owner to add an AI provider API key.',
        }
      case 'timeout':
        return { status: 504, code: 'AI_TIMEOUT', message: 'The AI agent took too long to respond. Please try again.' }
      case 'rate_limit':
        return { status: 429, code: 'AI_RATE_LIMITED', message: 'The AI agent is busy right now. Please wait a moment and try again.' }
      case 'invalid_request':
        return { status: 502, code: 'AI_INVALID_RESPONSE', message: 'The AI agent could not produce a valid response. Please try again.' }
      case 'unavailable':
        return { status: 502, code: 'AI_UNAVAILABLE', message: 'The AI provider is temporarily unavailable. Please try again later.' }
      default:
        return { status: 500, code: 'AI_INTERNAL', message: 'The AI agent failed unexpectedly. Please try again.' }
    }
  }

  return { status: 500, code: 'AI_INTERNAL', message: 'The AI agent failed unexpectedly. Please try again.' }
}
