import { getAiModelConfig, getApiKeyForProvider, getProviderName, getProviderOrder } from '@/lib/ai/config'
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
  fallbackProviders?: string[]
}

export async function testProviderConnection(env: Record<string, string | undefined> = process.env): Promise<AiHealthResult> {
  const providerName = getProviderName(env)
  const modelConfig = getAiModelConfig(env)
  const providerOrder = getProviderOrder(env, providerName)
  const configuredProviders = providerOrder.filter((name) => getApiKeyForProvider(name, env) !== null)
  const apiKeyPresent = configuredProviders.length > 0
  const apiKeySource = configuredProviders.map((name) => `${name.toUpperCase().replace(/-/g, '_')}_API_KEY`).join(', ')
  const baseUrl = providerBaseUrl(providerName)

  const base: AiHealthResult = {
    ok: false,
    provider: providerName,
    model: modelConfig.model,
    apiKeyPresent,
    apiKeySource,
    baseUrl,
    timeoutMs: modelConfig.timeoutMs,
    maxTokens: modelConfig.maxTokens,
    fallbackProviders: providerOrder.slice(1),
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
    const actualProvider = result.provider ?? providerName
    return {
      ...base,
      ok: true,
      provider: actualProvider,
      model: result.model,
      baseUrl: providerBaseUrl(actualProvider),
      latencyMs,
      response: result.text.slice(0, 200),
    }
  } catch (err: unknown) {
    const latencyMs = Date.now() - startedAt
    const message = err instanceof Error ? err.message : 'Unknown error'
    const code = (err as { code?: string })?.code ?? 'AI_PROVIDER_ERROR'
    logger.error('AI health test failed', { provider: providerName, model: modelConfig.model, latencyMs, error: message })
    return { ...base, ok: false, latencyMs, error: message, errorCode: code }
  }
}

export function getRuntimeConfig(env: Record<string, string | undefined> = process.env) {
  const provider = getProviderName(env)
  const providerOrder = getProviderOrder(env, provider)
  return {
    provider,
    fallbackProviders: providerOrder.slice(1),
    model: getAiModelConfig(env).model,
    timeoutMs: getAiModelConfig(env).timeoutMs,
    maxTokens: getAiModelConfig(env).maxTokens,
    temperature: getAiModelConfig(env).temperature,
    retryCount: getAiModelConfig(env).retryCount,
    historyLimit: Number(env.OPENAI_HISTORY_LIMIT ?? 20),
    hasOpenAiKey: Boolean(getApiKeyForProvider('openai', env)),
    hasOpenRouterKey: Boolean(getApiKeyForProvider('openrouter', env)),
    hasGeminiKey: Boolean(getApiKeyForProvider('gemini', env)),
  }
}

function providerBaseUrl(provider: string): string | null {
  if (provider === 'openai') return 'https://api.openai.com/v1'
  if (provider === 'openrouter') return 'https://openrouter.ai/api/v1'
  if (provider === 'gemini') return 'https://generativelanguage.googleapis.com/v1beta/openai/'
  return null
}
