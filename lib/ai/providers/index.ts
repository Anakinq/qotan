/**
 * Provider registry — maps provider names to factory functions.
 *
 * Each factory receives the environment and returns a configured AiProvider
 * instance, or null when the provider is not configured (missing API key etc.).
 * The gateway consults this registry to select the active provider.
 */

import { getAiApiKey, getAiModelConfig, type AiEnv } from '@/lib/ai/config'
import type { AiProvider } from '@/lib/ai/types'

export type ProviderFactory = (env: AiEnv) => AiProvider | null

const registry = new Map<string, ProviderFactory>()

function registerOpenAi(): void {
  registry.set('openai', (env: AiEnv) => {
    const apiKey = getAiApiKey(env)
    if (!apiKey) return null
    // Lazy import — only loads the OpenAI SDK when the provider is actually
    // selected, keeping startup fast when using a different provider.
    const { OpenAiProvider } = require('@/lib/ai/providers/openai') as typeof import('@/lib/ai/providers/openai')
    return new OpenAiProvider({ apiKey, config: getAiModelConfig(env) })
  })
}

registerOpenAi()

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
