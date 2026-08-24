import { getAiApiKey, getAiModelConfig, getApiKeyForProvider, getProviderName } from '@/lib/ai/config'
import { createGateway } from '@/lib/ai/gateway'
import { logger } from '@/lib/logger'

export interface AiHealthResult {
  ok: boolean
  provider: string
  model: string
  apiKeyPresent: boolean
  apiKeySource: string
  baseUrl: string | null
  timeoutMs: number
  maxTokens: number
  latencyMs?: number
  response?: string
  error?: string
  errorCode?: string
}

export async function testProviderConnection(env: Record<string, string | undefined> = process.env): Promise<AiHealthResult> {
  const providerName = getProviderName(env)
  const modelConfig = getAiModelConfig(env)
  const baseUrl = providerName === 'openrouter' ? 'https://openrouter.ai/api/v1' : 'https://api.openai.com/v1'

  let apiKeyPresent = false
  let apiKeySource = ''
  if (providerName === 'openrouter') {
    apiKeyPresent = Boolean(getApiKeyForProvider('openrouter', env))
    apiKeySource = 'OPENROUTER_API_KEY'
  } else {
    apiKeyPresent = Boolean(getAiApiKey(env))
    apiKeySource = 'OPENAI_API_KEY'
  }

  const base: AiHealthResult = {
    ok: false,
    provider: providerName,
    model: modelConfig.model,
    apiKeyPresent,
    apiKeySource,
    baseUrl,
    timeoutMs: modelConfig.timeoutMs,
    maxTokens: modelConfig.maxTokens,
  }

  if (!apiKeyPresent) {
    return { ...base, error: `Missing ${apiKeySource}`, errorCode: 'AI_NOT_CONFIGURED' }
  }

  const gateway = createGateway({ env })
  if (!gateway.available) {
    return { ...base, error: `Provider ${providerName} not configured`, errorCode: 'AI_NOT_CONFIGURED' }
  }

  const startedAt = Date.now()
  try {
    const result = await gateway.generateResponse({
      model: modelConfig.model,
      messages: [{ role: 'user', content: 'Respond with exactly: QOTAN TEST OK' }],
      temperature: 0,
      maxTokens: 16,
      timeoutMs: Math.min(modelConfig.timeoutMs, 15000),
    })
    const latencyMs = Date.now() - startedAt
    logger.info('AI health test succeeded', { provider: providerName, model: modelConfig.model, latencyMs })
    return { ...base, ok: true, latencyMs, response: result.text.slice(0, 200) }
  } catch (err: unknown) {
    const latencyMs = Date.now() - startedAt
    const message = err instanceof Error ? err.message : 'Unknown error'
    const code = (err as { code?: string })?.code ?? 'AI_PROVIDER_ERROR'
    logger.error('AI health test failed', { provider: providerName, model: modelConfig.model, latencyMs, error: message })
    return { ...base, ok: false, latencyMs, error: message, errorCode: code }
  }
}

export function getRuntimeConfig(env: Record<string, string | undefined> = process.env) {
  return {
    provider: getProviderName(env),
    model: getAiModelConfig(env).model,
    timeoutMs: getAiModelConfig(env).timeoutMs,
    maxTokens: getAiModelConfig(env).maxTokens,
    temperature: getAiModelConfig(env).temperature,
    retryCount: getAiModelConfig(env).retryCount,
    historyLimit: Number(env.OPENAI_HISTORY_LIMIT ?? 20),
    hasOpenAiKey: Boolean(getAiApiKey(env)),
    hasOpenRouterKey: Boolean(getApiKeyForProvider('openrouter', env)),
  }
}
