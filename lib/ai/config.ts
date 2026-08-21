/**
 * Centralized AI model configuration.
 *
 * Model names, temperature, max tokens, timeout and retry policy live here so
 * they are never hardcoded across the codebase. Environment overrides keep the
 * defaults usable out of the box. No dynamic model routing yet.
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

export const DEFAULT_MODEL = 'gpt-4o-mini'
export const DEFAULT_TEMPERATURE = 0.4
export const DEFAULT_MAX_TOKENS = 512
export const DEFAULT_TIMEOUT_MS = 30_000
export const DEFAULT_RETRY_COUNT = 2
export const DEFAULT_PROVIDER_NAME = 'openai'

const PLACEHOLDER_MARKERS = ['changeme', 'placeholder', 'your-key', 'sk-replace', 'xxx']

function isPlaceholder(value: string): boolean {
  const normalized = value.trim().toLowerCase()
  if (normalized.length === 0) return true
  return PLACEHOLDER_MARKERS.some((marker) => normalized.includes(marker))
}

function numberFromEnv(value: string | undefined, fallback: number): number {
  if (!value) return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function getAiModelConfig(env: AiEnv = process.env): AiModelConfig {
  return {
    model: env.OPENAI_MODEL?.trim() || DEFAULT_MODEL,
    temperature: numberFromEnv(env.OPENAI_TEMPERATURE, DEFAULT_TEMPERATURE),
    maxTokens: numberFromEnv(env.OPENAI_MAX_TOKENS, DEFAULT_MAX_TOKENS),
    timeoutMs: numberFromEnv(env.OPENAI_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
    retryCount: numberFromEnv(env.OPENAI_RETRY_COUNT, DEFAULT_RETRY_COUNT),
  }
}

export function isAiConfigured(env: AiEnv = process.env): boolean {
  const key = env.OPENAI_API_KEY
  return Boolean(key && key.trim() && !isPlaceholder(key))
}

export function getAiApiKey(env: AiEnv = process.env): string | null {
  const key = env.OPENAI_API_KEY
  if (!key || key.trim().length === 0 || isPlaceholder(key)) return null
  return key
}

/** Bounded conversation history (messages) sent to the model per turn. */
export function getHistoryMessageLimit(env: AiEnv = process.env): number {
  const value = numberFromEnv(env.OPENAI_HISTORY_LIMIT, 20)
  return Math.max(2, Math.min(value, 100))
}

/**
 * Name of the active AI provider (e.g. 'openai', 'anthropic', 'openrouter').
 * Defaults to 'openai' when not set. The gateway uses this to select the
 * correct provider from the registry.
 */
export function getProviderName(env: AiEnv = process.env): string {
  return env.AI_PROVIDER?.trim() || DEFAULT_PROVIDER_NAME
}
