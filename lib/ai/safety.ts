/**
 * AI configuration safety checks (Phase 1.8).
 *
 * Stateless, environment-only validation that catches the configuration
 * mistakes that historically broke QOTAN (see docs/PHASE19_STAGE1_REPORT.md):
 * a key in the wrong slot for the active provider, a vendor-prefixed model
 * slug used against raw OpenAI, or timeouts that exceed what the host
 * (serverless functions) will honor. No network calls, no secrets in output.
 */

import {
  getAiModelConfig,
  getApiKeyForProvider,
  getProviderName,
  type AiEnv,
} from '@/lib/ai/config'

export type AiIssueSeverity = 'error' | 'warning'

export interface AiConfigIssue {
  severity: AiIssueSeverity
  code: string
  message: string
}

/** OpenAI API keys start with `sk-proj-` (project keys). */
const OPENAI_KEY_PREFIX = 'sk-proj-'
/** OpenRouter keys start with `sk-or-v1-`. */
const OPENROUTER_KEY_PREFIX = 'sk-or-v1-'
/** Unprefixed model slugs that are valid raw OpenAI names (e.g. gpt-4o-mini). */
const OPENAI_MODEL_PATTERN = /^(gpt-[0-9]|o[1-4])/

/** Providers QOTAN knows how to build. Keys resolved by {@link getApiKeyForProvider}. */
const KNOWN_PROVIDERS = ['openai', 'openrouter'] as const

/**
 * A timeout above this is almost certainly unreachable on the default
 * serverless hosts QOTAN ships on (Vercel functions). QOTAN's own health
 * probe also caps its request at 15s.
 */
export const MAX_RECOMMENDED_TIMEOUT_MS = 60_000

/** The env-var name that holds a provider's API key (openrouter -> OPENROUTER_API_KEY). */
export function apiKeyEnvForProvider(provider: string): string {
  return `${provider.toUpperCase().replace(/-/g, '_')}_API_KEY`
}

/** Any non-empty raw value for a provider's key slot (placeholders included). */
function rawKey(env: AiEnv, provider: string): string | undefined {
  const key = env[apiKeyEnvForProvider(provider)]
  if (key === undefined || key === null) return undefined
  const trimmed = key.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/**
 * Run static safety checks over the AI environment. Returns an empty array
 * when the configuration looks sound; never throws.
 */
export function validateAiConfig(env: AiEnv = process.env): AiConfigIssue[] {
  const provider = getProviderName(env)
  const modelConfig = getAiModelConfig(env)
  const model = modelConfig.model
  const issues: AiConfigIssue[] = []

  const activeKeyEnv = apiKeyEnvForProvider(provider)
  const activeKey = getApiKeyForProvider(provider, env)
  const activeKeyRaw = rawKey(env, provider)

  if (!activeKey) {
    issues.push({
      severity: 'error',
      code: 'AI_KEY_MISSING',
      message: `No usable ${activeKeyEnv} for provider "${provider}". Set ${activeKeyEnv} (or change AI_PROVIDER) — AI requests will fail without it.`,
    })
  }

  // A key of the wrong type parked in the active provider's slot — the exact
  // failure PHASE19_STAGE1_REPORT traced to 503s.
  if (provider === 'openai' && activeKeyRaw?.startsWith(OPENROUTER_KEY_PREFIX)) {
    issues.push({
      severity: 'error',
      code: 'AI_KEY_PROVIDER_MISMATCH',
      message: `${activeKeyEnv} holds an OpenRouter-style key (${OPENROUTER_KEY_PREFIX}…), but AI_PROVIDER="openai". Move it to OPENROUTER_API_KEY and set AI_PROVIDER=openrouter, or replace it with a real OpenAI key (sk-proj-…).`,
    })
  }
  if (provider === 'openrouter' && activeKeyRaw?.startsWith(OPENAI_KEY_PREFIX)) {
    issues.push({
      severity: 'error',
      code: 'AI_KEY_PROVIDER_MISMATCH',
      message: `${activeKeyEnv} holds an OpenAI-style key (${OPENAI_KEY_PREFIX}…), but AI_PROVIDER="openrouter". Replace it with an OpenRouter key (${OPENROUTER_KEY_PREFIX}…), or set AI_PROVIDER=openai.`,
    })
  }

  // The PHASE19 trap in its quiet form: the active provider's slot is empty but
  // a key exists elsewhere, so requests fail with a misleading "provider not
  // configured" even though a key is present.
  if (!activeKey) {
    for (const other of KNOWN_PROVIDERS) {
      if (other === provider) continue
      const otherKey = getApiKeyForProvider(other, env)
      if (!otherKey) continue
      issues.push({
        severity: 'error',
        code: 'AI_KEY_WRONG_SLOT',
        message: `${activeKeyEnv} is not set, but a key is present in ${apiKeyEnvForProvider(other)}. With AI_PROVIDER="${provider}" requests read ${activeKeyEnv} and will fail. If that key belongs to ${provider}, move it to ${activeKeyEnv}; otherwise set AI_PROVIDER=${other}.`,
      })
    }
  }

  // A vendor-prefixed slug that only makes sense against OpenRouter, while the
  // active provider is raw OpenAI (which would reject "vendor/model").
  if (provider === 'openai' && model.includes('/')) {
    issues.push({
      severity: 'error',
      code: 'AI_MODEL_PROVIDER_MISMATCH',
      message: `Model "${model}" is vendor-prefixed (vendor/name) — that is an OpenRouter slug. Raw OpenAI expects a plain name (e.g. gpt-4o-mini); this model would be rejected by OpenAI. Set AI_PROVIDER=openrouter or change OPENAI_MODEL.`,
    })
  }

  // The reverse: an unprefixed slug against OpenRouter is uncommon; flag softly.
  if (provider === 'openrouter' && !model.includes('/') && !OPENAI_MODEL_PATTERN.test(model)) {
    issues.push({
      severity: 'warning',
      code: 'AI_MODEL_UNPREFIXED',
      message: `Model "${model}" has no vendor prefix. OpenRouter recommends "vendor/model" slugs (e.g. openai/gpt-4o-mini; add ":free" for the free tier).`,
    })
  }

  // Keys that are set but ignored by the active provider (only when the active
  // key is present, so this does not double-report the wrong-slot error above).
  if (activeKey) {
    for (const other of KNOWN_PROVIDERS) {
      if (other === provider) continue
      if (!rawKey(env, other)) continue
      issues.push({
        severity: 'warning',
        code: 'AI_KEY_IGNORED',
        message: `${apiKeyEnvForProvider(other)} is set but AI_PROVIDER="${provider}", so it is ignored. Set AI_PROVIDER=${other} to use it, or remove it.`,
      })
    }
  }

  if (modelConfig.timeoutMs > MAX_RECOMMENDED_TIMEOUT_MS) {
    issues.push({
      severity: 'warning',
      code: 'AI_TIMEOUT_TOO_HIGH',
      message: `OPENAI_TIMEOUT_MS=${modelConfig.timeoutMs} is above the recommended ${MAX_RECOMMENDED_TIMEOUT_MS}ms. On serverless hosts (e.g. Vercel) the function can time out before the provider responds.`,
    })
  }

  return issues
}

/** True when validation found at least one blocking (error-severity) issue. */
export function hasAiConfigErrors(issues: AiConfigIssue[]): boolean {
  return issues.some((issue) => issue.severity === 'error')
}