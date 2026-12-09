/**
 * Centralized AI model configuration.
 *
 * Model names, temperature, max tokens, timeout and retry policy live here so
 * they are never hardcoded across the codebase. Environment overrides keep the
 * defaults usable out of the box. Provider failover uses provider-specific
 * model names so a vendor model slug is never sent to the wrong API.
 */

export interface AiModelConfig {
  model: string
  temperature: number
  maxTokens: number
  timeoutMs: number
  retryCount: number
}

/** Minimal env surface used by AI configuration (lint-safe, no NodeJS global). */
export type AiEnv = Readonly<Record<string, string | undefined>>

export const DEFAULT_MODEL = 'openai/gpt-4o-mini'
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini'
export const DEFAULT_GEMINI_MODEL = 'gemini-3.1-flash-lite'
export const DEFAULT_TEMPERATURE = 0.4
export const DEFAULT_MAX_TOKENS = 512
export const DEFAULT_TIMEOUT_MS = 15_000
export const DEFAULT_RETRY_COUNT = 1
export const DEFAULT_PROVIDER_NAME = 'openrouter'
export const DEFAULT_FALLBACK_PROVIDERS = ['gemini', 'openai'] as const
export const SUPPORTED_AI_PROVIDERS = ['openai', 'openrouter', 'gemini'] as const

const PLACEHOLDER_MARKERS = ['changeme', 'placeholder', 'your-key', 'your-gemini-api-key', 'sk-replace', 'xxx']

function isPlaceholder(value: string): boolean {
  const normalized = value.trim().toLowerCase()
  if (normalized.length === 0) return true
  return PLACEHOLDER_MARKERS.some((marker) => normalized.includes(marker))
}

function isValidKey(value: string | undefined): value is string {
  return Boolean(value && value.trim() && !isPlaceholder(value))
}

function numberFromEnv(value: string | undefined, fallback: number): number {
  if (!value) return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function getAiModelConfig(env: AiEnv = process.env): AiModelConfig {
  const provider = getProviderName(env)
  const defaultModel = provider === 'gemini'
    ? DEFAULT_GEMINI_MODEL
    : provider === 'openai'
      ? DEFAULT_OPENAI_MODEL
      : DEFAULT_MODEL
  const modelEnv = provider === 'gemini' ? env.GEMINI_MODEL : env.OPENAI_MODEL
  return {
    model: modelEnv?.trim() || defaultModel,
    temperature: numberFromEnv(env.OPENAI_TEMPERATURE, DEFAULT_TEMPERATURE),
    maxTokens: numberFromEnv(env.OPENAI_MAX_TOKENS, DEFAULT_MAX_TOKENS),
    timeoutMs: numberFromEnv(env.OPENAI_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
    retryCount: numberFromEnv(env.OPENAI_RETRY_COUNT, DEFAULT_RETRY_COUNT),
  }
}

export function isAiConfigured(env: AiEnv = process.env): boolean {
  return getProviderOrder(env).some((provider) => getApiKeyForProvider(provider, env) !== null)
}

/** Primary provider followed by configured fallback providers, with duplicates removed. */
export function getProviderOrder(env: AiEnv = process.env, primaryName = getProviderName(env)): string[] {
  const configuredFallbacks = env.AI_FALLBACK_PROVIDERS === undefined
    ? DEFAULT_FALLBACK_PROVIDERS
    : env.AI_FALLBACK_PROVIDERS.split(',').map((name) => name.trim()).filter(Boolean)
  return Array.from(new Set([primaryName, ...configuredFallbacks.filter((name) => name !== primaryName)]))
}

/** Resolve a provider-specific model for a fallback attempt. */
export function getFallbackModelForProvider(providerName: string, env: AiEnv = process.env): string {
  if (providerName === 'gemini') {
    return env.GEMINI_FALLBACK_MODEL?.trim() || env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL
  }
  if (providerName === 'openai') {
    return env.OPENAI_FALLBACK_MODEL?.trim() || DEFAULT_OPENAI_MODEL
  }
  if (providerName === 'openrouter') {
    return env.OPENROUTER_FALLBACK_MODEL?.trim() || DEFAULT_MODEL
  }
  return env.OPENAI_FALLBACK_MODEL?.trim() || DEFAULT_MODEL
}

export function getAiApiKey(env: AiEnv = process.env): string | null {
  return isValidKey(env.OPENAI_API_KEY) ? env.OPENAI_API_KEY : null
}

/**
 * Resolve the API key for a provider by convention: the provider's name in
 * SCREAMING_SNAKE_CASE followed by _API_KEY (openai -> OPENAI_API_KEY,
 * openrouter -> OPENROUTER_API_KEY, ...). Returns null when unset/placeholder.
 */
export function getApiKeyForProvider(providerName: string, env: AiEnv = process.env): string | null {
  const envName = `${providerName.toUpperCase().replace(/-/g, '_')}_API_KEY`
  const key = env[envName]
  return isValidKey(key) ? key : null
}

/** Bounded conversation history (messages) sent to the model per turn. */
export function getHistoryMessageLimit(env: AiEnv = process.env): number {
  const value = numberFromEnv(env.OPENAI_HISTORY_LIMIT, 20)
  return Math.max(2, Math.min(value, 100))
}

/**
 * Name of the active AI provider (e.g. 'openai', 'openrouter').
 * Defaults to 'openrouter' when not set. The gateway uses this to select the
 * correct provider from the registry.
 */
export function getProviderName(env: AiEnv = process.env): string {
  return env.AI_PROVIDER?.trim() || DEFAULT_PROVIDER_NAME
}
