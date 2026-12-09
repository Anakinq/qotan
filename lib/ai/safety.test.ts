import { describe, expect, it } from 'vitest'

import { MAX_RECOMMENDED_TIMEOUT_MS, hasAiConfigErrors, validateAiConfig } from '@/lib/ai/safety'

const OPENROUTER_KEY = 'sk-or-v1-test-key'
const OPENAI_KEY = 'sk-proj-test-key'

function codes(env: Record<string, string | undefined>) {
  return validateAiConfig(env).map((issue) => issue.code)
}

function messages(env: Record<string, string | undefined>) {
  return validateAiConfig(env).map((issue) => issue.message)
}

describe('AI configuration safety validation', () => {
  it('flags a missing key for the active provider when nothing is configured', () => {
    const issues = validateAiConfig({})
    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('error')
    expect(issues[0].code).toBe('AI_KEY_MISSING')
    expect(issues[0].message).toContain('OPENROUTER_API_KEY')
  })

  it('accepts a healthy OpenRouter configuration', () => {
    const issues = validateAiConfig({
      AI_PROVIDER: 'openrouter',
      OPENROUTER_API_KEY: OPENROUTER_KEY,
      OPENAI_MODEL: 'openai/gpt-4o-mini',
    })
    expect(issues).toEqual([])
  })

  it('detects an OpenRouter-style key parked in the OpenAI slot (PHASE19 root cause)', () => {
    const issues = validateAiConfig({
      AI_PROVIDER: 'openai',
      OPENAI_API_KEY: OPENROUTER_KEY,
    })
    const mismatch = issues.find((issue) => issue.code === 'AI_KEY_PROVIDER_MISMATCH')
    expect(mismatch).toBeDefined()
    expect(mismatch?.severity).toBe('error')
    expect(mismatch?.message).toContain('sk-or-v1-')
    expect(mismatch?.message).toContain('OPENROUTER_API_KEY')
  })

  it('detects an OpenAI-style key parked in the OpenRouter slot', () => {
    const issues = validateAiConfig({
      AI_PROVIDER: 'openrouter',
      OPENROUTER_API_KEY: OPENAI_KEY,
    })
    expect(issues.some((issue) => issue.code === 'AI_KEY_PROVIDER_MISMATCH')).toBe(true)
  })

  it('flags the quiet wrong-slot trap: OpenRouter key set, but provider slot empty', () => {
    // The historical failure mode: an OpenRouter key sitting under OPENAI_API_KEY
    // while AI_PROVIDER defaults to openrouter and OPENROUTER_API_KEY is empty.
    const issues = validateAiConfig({
      AI_PROVIDER: 'openrouter',
      OPENAI_API_KEY: OPENROUTER_KEY,
    })
    expect(issues.some((issue) => issue.code === 'AI_KEY_MISSING')).toBe(true)
    const wrongSlot = issues.find((issue) => issue.code === 'AI_KEY_WRONG_SLOT')
    expect(wrongSlot).toBeDefined()
    expect(wrongSlot?.severity).toBe('error')
    expect(wrongSlot?.message).toContain('OPENROUTER_API_KEY')
  })

  it('rejects a vendor-prefixed model slug against raw OpenAI', () => {
    const issues = validateAiConfig({
      AI_PROVIDER: 'openai',
      OPENAI_API_KEY: OPENAI_KEY,
      OPENAI_MODEL: 'openai/gpt-4o-mini',
    })
    const mismatch = issues.find((issue) => issue.code === 'AI_MODEL_PROVIDER_MISMATCH')
    expect(mismatch).toBeDefined()
    expect(mismatch?.severity).toBe('error')
  })

  it('accepts a plain OpenAI model name against raw OpenAI', () => {
    const issues = validateAiConfig({
      AI_PROVIDER: 'openai',
      OPENAI_API_KEY: OPENAI_KEY,
      OPENAI_MODEL: 'gpt-4o-mini',
    })
    expect(issues.filter((issue) => issue.code === 'AI_MODEL_PROVIDER_MISMATCH')).toHaveLength(0)
  })

  it('does not warn about unprefixed models that are plain OpenAI names', () => {
    const issues = validateAiConfig({
      AI_PROVIDER: 'openrouter',
      OPENROUTER_API_KEY: OPENROUTER_KEY,
      OPENAI_MODEL: 'gpt-4o-mini',
    })
    expect(issues.some((issue) => issue.code === 'AI_MODEL_UNPREFIXED')).toBe(false)
    expect(issues).toEqual([])
  })

  it('warns about an unprefixed model against OpenRouter when it is not an OpenAI name', () => {
    const issues = validateAiConfig({
      AI_PROVIDER: 'openrouter',
      OPENROUTER_API_KEY: OPENROUTER_KEY,
      OPENAI_MODEL: 'llama-3.1-8b',
    })
    const issue = issues.find((item) => item.code === 'AI_MODEL_UNPREFIXED')
    expect(issue).toBeDefined()
    expect(issue?.severity).toBe('warning')
  })

  it('warns when a timeout exceeds the recommended ceiling for the host', () => {
    const issues = validateAiConfig({
      AI_PROVIDER: 'openrouter',
      OPENROUTER_API_KEY: OPENROUTER_KEY,
      OPENAI_TIMEOUT_MS: String(MAX_RECOMMENDED_TIMEOUT_MS + 1),
    })
    const issue = issues.find((item) => item.code === 'AI_TIMEOUT_TOO_HIGH')
    expect(issue).toBeDefined()
    expect(issue?.severity).toBe('warning')
    expect(issue?.message).toContain(String(MAX_RECOMMENDED_TIMEOUT_MS))
  })

  it('does not warn about timeouts at or below the ceiling', () => {
    expect(codes({ AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: OPENROUTER_KEY, OPENAI_TIMEOUT_MS: '15000' })).not.toContain('AI_TIMEOUT_TOO_HIGH')
    expect(codes({ AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: OPENROUTER_KEY, OPENAI_TIMEOUT_MS: String(MAX_RECOMMENDED_TIMEOUT_MS) })).not.toContain('AI_TIMEOUT_TOO_HIGH')
  })

  it('warns about a key that is set but ignored by the active provider', () => {
    const issues = validateAiConfig({
      AI_PROVIDER: 'openrouter',
      AI_FALLBACK_PROVIDERS: 'gemini',
      OPENROUTER_API_KEY: OPENROUTER_KEY,
      OPENAI_API_KEY: OPENAI_KEY,
    })
    const issue = issues.find((item) => item.code === 'AI_KEY_IGNORED')
    expect(issue).toBeDefined()
    expect(issue?.severity).toBe('warning')
    expect(issue?.message).toContain('OPENAI_API_KEY')
  })

  it('does not report stray keys as mismatches when the active slot is empty', () => {
    // Only AI_KEY_MISSING + AI_KEY_WRONG_SLOT should surface, no AI_KEY_IGNORED.
    expect(codes({ AI_PROVIDER: 'openrouter', OPENAI_API_KEY: OPENAI_KEY })).not.toContain('AI_KEY_IGNORED')
  })

  it('treats a missing primary as a warning when Gemini fallback is configured', () => {
    const issues = validateAiConfig({ AI_PROVIDER: 'openrouter', GEMINI_API_KEY: 'gemini-test-key' })
    expect(issues.some((issue) => issue.code === 'AI_PRIMARY_KEY_MISSING' && issue.severity === 'warning')).toBe(true)
    expect(issues.some((issue) => issue.severity === 'error')).toBe(false)
  })

  it('accepts Gemini as the primary provider', () => {
    expect(validateAiConfig({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'gemini-test-key' })).toEqual([])
  })

  it('treats placeholder keys as missing', () => {
    const issues = validateAiConfig({
      AI_PROVIDER: 'openai',
      OPENAI_API_KEY: 'changeme',
    })
    expect(issues.some((issue) => issue.code === 'AI_KEY_MISSING')).toBe(true)
  })

  it('hasAiConfigErrors reflects severity', () => {
    expect(hasAiConfigErrors([])).toBe(false)
    expect(hasAiConfigErrors([{ severity: 'warning', code: 'AI_KEY_IGNORED', message: 'x' }])).toBe(false)
    expect(hasAiConfigErrors([{ severity: 'error', code: 'AI_KEY_MISSING', message: 'x' }])).toBe(true)
  })

  it('never includes secret material in messages', () => {
    for (const message of messages({ AI_PROVIDER: 'openai', OPENAI_API_KEY: OPENROUTER_KEY, OPENROUTER_API_KEY: 'sk-or-v1-secret-value' })) {
      expect(message.toLowerCase()).not.toContain('sk-or-v1-secret-value')
      expect(message.toLowerCase()).not.toContain(OPENROUTER_KEY)
      expect(message.toLowerCase()).not.toContain(OPENAI_KEY)
    }
  })
})
