/**
 * Provider factory — the single place Qotan chooses a model provider.
 *
 * Returns null (never throws) when AI is not configured, so the dashboard and
 * all non-AI features keep working without an API key. The API key is consumed
 * server-side here and never escapes.
 */

import { getAiApiKey, getAiModelConfig, isAiConfigured } from '@/lib/ai/config'
import { OpenAiProvider } from '@/lib/ai/providers/openai'
import type { AiProvider } from '@/lib/ai/types'

export function createAiProvider(): AiProvider | null {
  const apiKey = getAiApiKey()
  if (!apiKey) return null
  return new OpenAiProvider({ apiKey, config: getAiModelConfig() })
}

export function isAiProviderAvailable(): boolean {
  return isAiConfigured()
}
