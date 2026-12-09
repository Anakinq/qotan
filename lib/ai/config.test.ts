import { describe, expect, it } from 'vitest'

import {
  DEFAULT_MAX_TOKENS,
  DEFAULT_MODEL,
  DEFAULT_RETRY_COUNT,
  DEFAULT_TEMPERATURE,
  DEFAULT_TIMEOUT_MS,
  getAiApiKey,
  getAiModelConfig,
  getFallbackModelForProvider,
  getHistoryMessageLimit,
  getProviderOrder,
  isAiConfigured,
} from '@/lib/ai/config'

describe('AI model configuration', () => {
  it('returns sensible defaults when nothing is configured', () => {
    const config = getAiModelConfig({})

    expect(config.model).toBe(DEFAULT_MODEL)
    expect(config.temperature).toBe(DEFAULT_TEMPERATURE)
    expect(config.maxTokens).toBe(DEFAULT_MAX_TOKENS)
    expect(config.timeoutMs).toBe(DEFAULT_TIMEOUT_MS)
    expect(config.retryCount).toBe(DEFAULT_RETRY_COUNT)
  })

  it('honours environment overrides and clamps bad numbers to defaults', () => {
    const config = getAiModelConfig({
      OPENAI_MODEL: 'gpt-4.1-mini',
      OPENAI_TEMPERATURE: '0.9',
      OPENAI_MAX_TOKENS: '1024',
      OPENAI_TIMEOUT_MS: 'not-a-number',
      OPENAI_RETRY_COUNT: '3',
    })

    expect(config.model).toBe('gpt-4.1-mini')
    expect(config.temperature).toBe(0.9)
    expect(config.maxTokens).toBe(1024)
    expect(config.timeoutMs).toBe(DEFAULT_TIMEOUT_MS)
    expect(config.retryCount).toBe(3)
  })

  it('uses a provider-specific Gemini model and the requested fallback order', () => {
    expect(getAiModelConfig({ AI_PROVIDER: 'gemini' }).model).toBe('gemini-3.1-flash-lite')
    expect(getAiModelConfig({ AI_PROVIDER: 'gemini', GEMINI_MODEL: 'gemini-custom' }).model).toBe('gemini-custom')
    expect(getProviderOrder({ AI_PROVIDER: 'openrouter' })).toEqual(['openrouter', 'gemini', 'openai'])
    expect(getProviderOrder({ AI_PROVIDER: 'gemini' })).toEqual(['gemini', 'openai'])
    expect(getProviderOrder({ AI_PROVIDER: 'openrouter', AI_FALLBACK_PROVIDERS: 'openai,gemini,openai' })).toEqual(['openrouter', 'openai', 'gemini'])
    expect(getFallbackModelForProvider('gemini', {})).toBe('gemini-3.1-flash-lite')
  })

  it('recognizes only real API keys as configured', () => {
    expect(isAiConfigured({ OPENAI_API_KEY: 'sk-proj-real-key-123' })).toBe(true)
    expect(isAiConfigured({})).toBe(false)
    expect(isAiConfigured({ OPENAI_API_KEY: '' })).toBe(false)
    expect(isAiConfigured({ OPENAI_API_KEY: 'changeme' })).toBe(false)
    expect(isAiConfigured({ OPENAI_API_KEY: 'xxx' })).toBe(false)
  })

  it('returns the key only when real and never a placeholder', () => {
    expect(getAiApiKey({ OPENAI_API_KEY: 'sk-proj-abc' })).toBe('sk-proj-abc')
    expect(getAiApiKey({ OPENAI_API_KEY: 'your-key' })).toBeNull()
    expect(getAiApiKey({})).toBeNull()
  })

  it('bounds the history limit to a sane window', () => {
    expect(getHistoryMessageLimit({})).toBe(20)
    expect(getHistoryMessageLimit({ OPENAI_HISTORY_LIMIT: '5' })).toBe(5)
    expect(getHistoryMessageLimit({ OPENAI_HISTORY_LIMIT: '1' })).toBe(2)
    expect(getHistoryMessageLimit({ OPENAI_HISTORY_LIMIT: '5000' })).toBe(100)
  })
})
