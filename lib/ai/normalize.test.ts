import { describe, expect, it } from 'vitest'

import { AiProviderError } from '@/lib/ai/types'
import { mapProviderErrorToUserMessage, normalizeProviderResult, normalizeProviderText } from '@/lib/ai/normalize'

describe('response normalization', () => {
  it('trims provider output', () => {
    expect(normalizeProviderText('  hello world\n')).toBe('hello world')
    expect(normalizeProviderText(null)).toBe('')
    expect(normalizeProviderText(undefined)).toBe('')
  })

  it('builds a typed normalized response', () => {
    const response = normalizeProviderResult({
      text: '  Yes, we deliver nationwide.  ',
      model: 'gpt-4o-mini',
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
      latencyMs: 812,
      maxTokens: 512,
    })

    expect(response.text).toBe('Yes, we deliver nationwide.')
    expect(response.model).toBe('gpt-4o-mini')
    expect(response.usage?.totalTokens).toBe(15)
    expect(response.latencyMs).toBe(812)
  })

  it('rejects empty provider output', () => {
    expect(() =>
      normalizeProviderResult({ text: '   ', model: 'm', usage: null, latencyMs: 1, maxTokens: 512 }),
    ).toThrow(AiProviderError)
  })

  it('rejects absurdly large provider output as invalid', () => {
    expect(() =>
      normalizeProviderResult({ text: 'x'.repeat(10_000), model: 'm', usage: null, latencyMs: 1, maxTokens: 512 }),
    ).toThrow(AiProviderError)
  })
})

describe('provider error mapping', () => {
  it('never leaks provider internals to the user', () => {
    const safe = mapProviderErrorToUserMessage(new AiProviderError('configuration', 'Bad key sk-proj-secret at host:443'))
    expect(safe.message).not.toContain('sk-proj')
    expect(safe.message).not.toContain('host:443')
    expect(safe.status).toBe(503)
  })

  it('maps each provider code to a safe status and message', () => {
    const cases: [AiProviderError['code'], number][] = [
      ['configuration', 503],
      ['timeout', 504],
      ['rate_limit', 429],
      ['invalid_request', 502],
      ['unavailable', 502],
      ['internal', 500],
    ]

    for (const [code, status] of cases) {
      const safe = mapProviderErrorToUserMessage(new AiProviderError(code, `raw ${code} detail`))
      expect(safe.status).toBe(status)
      expect(safe.code).toMatch(/^AI_/)
    }
  })

  it('maps unknown errors to a generic internal error', () => {
    const safe = mapProviderErrorToUserMessage(new Error('weird internal thing'))
    expect(safe.status).toBe(500)
    expect(safe.message).not.toContain('weird internal thing')
  })
})
