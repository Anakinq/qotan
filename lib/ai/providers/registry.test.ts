import { describe, expect, it } from 'vitest'

import { getProviderName } from '@/lib/ai/config'
import { createGateway } from '@/lib/ai/gateway'
import { OPENROUTER_BASE_URL, createProviderByName, isProviderRegistered, listProviders } from '@/lib/ai/providers'

describe('provider registry', () => {
  it('registers the built-in providers', () => {
    expect(listProviders()).toEqual(expect.arrayContaining(['openai', 'openrouter', 'gemini']))
    expect(isProviderRegistered('openrouter')).toBe(true)
    expect(isProviderRegistered('gemini')).toBe(true)
  })

  it('returns null for unknown providers', () => {
    expect(createProviderByName('does-not-exist', {})).toBeNull()
  })

  it('creates an openrouter provider when OPENROUTER_API_KEY is set', () => {
    const provider = createProviderByName('openrouter', {
      OPENROUTER_API_KEY: 'sk-or-v1-real-key',
      OPENAI_MODEL: 'meta-llama/llama-3.3-70b-instruct:free',
    })
    expect(provider).not.toBeNull()
    expect(provider?.name).toBe('openrouter')
  })

  it('returns null when the openrouter key is missing or a placeholder', () => {
    expect(createProviderByName('openrouter', {})).toBeNull()
    expect(createProviderByName('openrouter', { OPENROUTER_API_KEY: '' })).toBeNull()
    expect(createProviderByName('openrouter', { OPENROUTER_API_KEY: 'your-key' })).toBeNull()
  })

  it('creates Gemini with its own server-side API key', () => {
    const provider = createProviderByName('gemini', { GEMINI_API_KEY: 'gemini-test-key' })
    expect(provider?.name).toBe('gemini')
    expect(createProviderByName('gemini', { GEMINI_API_KEY: 'your-gemini-api-key' })).toBeNull()
  })

  it('gateway availability follows AI_PROVIDER selection', () => {
    expect(getProviderName({ AI_PROVIDER: ' openrouter ' })).toBe('openrouter')

    const configured = createGateway({
      providerName: 'openrouter',
      env: { OPENROUTER_API_KEY: 'sk-or-v1-real-key' },
    })
    expect(configured.available).toBe(true)

    const unconfigured = createGateway({ providerName: 'openrouter', env: {} })
    expect(unconfigured.available).toBe(false)
    const fallbackOnly = createGateway({
      providerName: 'openrouter',
      env: { GEMINI_API_KEY: 'gemini-test-key' },
    })
    expect(fallbackOnly.available).toBe(true)
    expect(OPENROUTER_BASE_URL).toContain('openrouter.ai')
  })
})
