import { describe, expect, it } from 'vitest'

import { getAiProviderReadiness } from './system-health'

describe('platform system health', () => {
  it('recognizes Gemini as a configured primary provider without exposing its key', () => {
    const result = getAiProviderReadiness({
      AI_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'test-secret',
    })

    expect(result).toMatchObject({
      name: 'AI provider configuration',
      status: 'healthy',
    })
    expect(result.detail).toContain('Primary provider gemini is configured')
    expect(result.detail).not.toContain('test-secret')
  })

  it('warns when only a fallback provider is configured', () => {
    const result = getAiProviderReadiness({
      AI_PROVIDER: 'openrouter',
      OPENROUTER_API_KEY: 'placeholder',
      AI_FALLBACK_PROVIDERS: 'gemini,openai',
      GEMINI_API_KEY: 'test-secret',
    })

    expect(result.status).toBe('warning')
    expect(result.detail).toContain('fallback(s) available: gemini')
  })

  it('reports an unavailable configuration when no supported key is present', () => {
    const result = getAiProviderReadiness({
      AI_PROVIDER: 'openrouter',
      AI_FALLBACK_PROVIDERS: 'gemini,openai',
    })

    expect(result.status).toBe('unavailable')
    expect(result.detail).not.toContain('API_KEY')
  })

  it('reports an unsupported primary provider without treating an OpenAI key as a match', () => {
    const result = getAiProviderReadiness({
      AI_PROVIDER: 'unknown-provider',
      OPENAI_API_KEY: 'test-secret',
    })

    expect(result.status).toBe('unavailable')
    expect(result.detail).toContain('Unsupported primary provider')
    expect(result.detail).not.toContain('test-secret')
  })
})
