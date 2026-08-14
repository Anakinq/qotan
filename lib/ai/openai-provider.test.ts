import OpenAI from 'openai'
import { describe, expect, it } from 'vitest'

import { mapOpenAiError } from '@/lib/ai/openai-provider'
import { AiProviderError } from '@/lib/ai/types'

function fakeInstanceOf(ctor: new (...args: never[]) => unknown): unknown {
  return Object.create(ctor.prototype)
}

describe('OpenAI error mapping', () => {
  it('classifies timeouts and connection failures as retryable', () => {
    const timeout = mapOpenAiError(fakeInstanceOf(OpenAI.APIConnectionTimeoutError))
    expect(timeout).toBeInstanceOf(AiProviderError)
    expect(timeout.code).toBe('timeout')
    expect(timeout.retryable).toBe(true)

    const connection = mapOpenAiError(fakeInstanceOf(OpenAI.APIConnectionError))
    expect(connection.code).toBe('unavailable')
    expect(connection.retryable).toBe(true)
  })

  it('classifies auth failures as a configuration problem (not retryable)', () => {
    const error = mapOpenAiError(fakeInstanceOf(OpenAI.AuthenticationError))
    expect(error.code).toBe('configuration')
    expect(error.retryable).toBe(false)
  })

  it('classifies rate limits as retryable rate_limit', () => {
    const error = mapOpenAiError(fakeInstanceOf(OpenAI.RateLimitError))
    expect(error.code).toBe('rate_limit')
    expect(error.retryable).toBe(true)
  })

  it('classifies 5xx as retryable unavailability', () => {
    const error = mapOpenAiError(fakeInstanceOf(OpenAI.InternalServerError))
    expect(error.code).toBe('unavailable')
    expect(error.retryable).toBe(true)
  })

  it('classifies malformed requests as non-retryable invalid_request', () => {
    const error = mapOpenAiError(fakeInstanceOf(OpenAI.BadRequestError))
    expect(error.code).toBe('invalid_request')
    expect(error.retryable).toBe(false)
  })

  it('never embeds the raw provider message in the error surface', () => {
    const raw = fakeInstanceOf(OpenAI.APIError) as { message: string; status: number | null }
    raw.message = 'request failed with key sk-proj-abc'
    raw.status = 500
    const error = mapOpenAiError(raw)
    expect(error.message).not.toContain('sk-proj-abc')
  })
})
