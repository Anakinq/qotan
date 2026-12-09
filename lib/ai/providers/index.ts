/**
 * Provider registry — maps provider names to factory functions.
 *
 * Each factory receives the environment and returns a configured AiProvider
 * instance, or null when the provider is not configured (missing API key etc.).
 * The gateway consults this registry to select the active provider.
 */

import { getAiApiKey, getAiModelConfig, getApiKeyForProvider, type AiEnv } from '@/lib/ai/config'
import { OpenAiProvider } from '@/lib/ai/providers/openai'
import type { AiProvider } from '@/lib/ai/types'

export type ProviderFactory = (env: AiEnv) => AiProvider | null

const registry = new Map<string, ProviderFactory>()

/** OpenRouter exposes an OpenAI-compatible API at this base URL. */
export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'
/** Google exposes Gemini through an OpenAI-compatible chat-completions endpoint. */
export const GEMINI_OPENAI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/'

function registerOpenAi(): void {
  registry.set('openai', (env: AiEnv) => {
    const apiKey = getAiApiKey(env)
    if (!apiKey) return null
    return new OpenAiProvider({ apiKey, config: getAiModelConfig(env) })
  })
}

function registerOpenRouter(): void {
  registry.set('openrouter', (env: AiEnv) => {
    const apiKey = getApiKeyForProvider('openrouter', env)
    if (!apiKey) return null
    return new OpenAiProvider({
      apiKey,
      config: getAiModelConfig(env),
      baseUrl: OPENROUTER_BASE_URL,
      name: 'openrouter',
    })
  })
}

function registerGemini(): void {
  registry.set('gemini', (env: AiEnv) => {
    const apiKey = getApiKeyForProvider('gemini', env)
    if (!apiKey) return null
    return new OpenAiProvider({
      apiKey,
      config: getAiModelConfig(env),
      baseUrl: GEMINI_OPENAI_BASE_URL,
      name: 'gemini',
    })
  })
}

registerOpenAi()
registerOpenRouter()
registerGemini()

/**
 * List all registered provider names.
 */
export function listProviders(): string[] {
  return Array.from(registry.keys())
}

/**
 * Create a provider by name. Returns null when:
 * - The name is unknown
 * - The provider is not configured (missing API key)
 */
export function createProviderByName(name: string, env: AiEnv = process.env): AiProvider | null {
  const factory = registry.get(name)
  if (!factory) return null
  return factory(env)
}

/**
 * Check if a provider name is registered (regardless of configuration).
 */
export function isProviderRegistered(name: string): boolean {
  return registry.has(name)
}
