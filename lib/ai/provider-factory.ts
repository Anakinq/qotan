/**
 * Provider factory — the single place Qotan chooses a model provider.
 *
 * Delegates to the provider registry using the AI_PROVIDER env var (default:
 * 'openrouter'). Returns null (never throws) when AI is not configured, so the
 * dashboard and all non-AI features keep working without an API key. The API
 * key is consumed server-side here and never escapes.
 */

import { getProviderName } from '@/lib/ai/config'
import { createProviderByName, isProviderRegistered } from '@/lib/ai/providers'
import type { AiProvider } from '@/lib/ai/types'

export function createAiProvider(env: typeof process.env = process.env): AiProvider | null {
  return createProviderByName(getProviderName(env), env)
}

export function isAiProviderAvailable(env: typeof process.env = process.env): boolean {
  const name = getProviderName(env)
  return isProviderRegistered(name) && createProviderByName(name, env) !== null
}
