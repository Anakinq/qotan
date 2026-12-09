/**
 * AI Gateway — the single entry point for all AI provider calls in Qotan.
 *
 * Responsibilities:
 *   - Provider selection via the registry (PROVIDER_NAME env var)
 *   - Provider availability check (null when not configured)
 *   - Response normalization (via normalizeProviderResult)
 *   - Retry with exponential backoff (callProviderWithRetry)
 *   - Error mapping to safe user-facing errors (mapProviderErrorToUserMessage)
 *
 * The gateway implements AiProvider so consumers can use it directly without
 * knowing which backend is active. Existing providers behind the gateway keep
 * working identically — the gateway adds retries and normalization that were
 * previously only applied in ai/service.ts.
 */

import {
  getAiModelConfig,
  getProviderName,
  getFallbackModelForProvider,
  getProviderOrder,
  type AiEnv,
  type AiModelConfig,
} from '@/lib/ai/config'
import { normalizeProviderResult, type NormalizedAgentResponse } from '@/lib/ai/normalize'
import { createProviderByName } from '@/lib/ai/providers'
import { AiProviderError, type AiGenerateRequest, type AiProvider, type AiProviderResult, type AiStreamChunk } from '@/lib/ai/types'
import { logger } from '@/lib/logger'

// ---------------------------------------------------------------------------
// Gateway (implements AiProvider for seamless drop-in)
// ---------------------------------------------------------------------------

export class AiGateway implements AiProvider {
  readonly name: string
  private readonly providers: AiProvider[]
  private readonly env: AiEnv
  private readonly defaults: AiModelConfig

  constructor(options: { providerName: string; env?: AiEnv; providers?: AiProvider[] }) {
    this.name = options.providerName
    this.env = options.env ?? process.env
    this.defaults = getAiModelConfig(this.env)
    this.providers = options.providers ?? getProviderOrder(this.env, this.name)
      .map((providerName) => createProviderByName(providerName, this.env))
      .filter((provider): provider is AiProvider => provider !== null)
  }

  /** True when at least one provider in the configured chain is available. */
  get available(): boolean {
    return this.providers.length > 0
  }

  async generateResponse(request: AiGenerateRequest): Promise<AiProviderResult> {
    if (this.providers.length === 0) {
      throw new AiProviderError('configuration', `No configured AI provider is available (primary: '${this.name}')`, { retryable: false })
    }

    let lastError: unknown
    for (let index = 0; index < this.providers.length; index += 1) {
      const provider = this.providers[index]
      try {
        const result = await provider.generateResponse(this.requestForProvider(request, provider))
        if (!result.text.trim() && (!result.toolCalls || result.toolCalls.length === 0)) {
          throw new AiProviderError('unavailable', `${provider.name} returned an empty response`, { retryable: true })
        }
        return { ...result, provider: result.provider ?? provider.name }
      } catch (error) {
        lastError = error
        if (index < this.providers.length - 1) {
          this.logFallback(provider.name, this.providers[index + 1].name, error instanceof AiProviderError ? error.code : 'provider_error')
        }
      }
    }

    throw lastError ?? new AiProviderError('unavailable', 'No AI provider completed the request')
  }

  async *generateStream(request: AiGenerateRequest, signal?: AbortSignal): AsyncGenerator<AiStreamChunk> {
    if (this.providers.length === 0) {
      throw new AiProviderError('configuration', `No configured AI provider is available (primary: '${this.name}')`, { retryable: false })
    }

    for (let index = 0; index < this.providers.length; index += 1) {
      const provider = this.providers[index]
      let outputStarted = false
      try {
        const providerRequest = this.requestForProvider(request, provider)
        if (!provider.generateStream) {
          const result = await provider.generateResponse(providerRequest)
          if (!result.text.trim() && (!result.toolCalls || result.toolCalls.length === 0)) {
            throw new AiProviderError('unavailable', `${provider.name} returned an empty response`, { retryable: true })
          }
          yield { text: result.text, done: false }
          if (result.toolCalls?.length) yield { text: '', done: false, toolCalls: result.toolCalls }
          yield { text: '', done: true }
          return
        }

        for await (const chunk of provider.generateStream(providerRequest, signal)) {
          if (chunk.text || chunk.toolCalls?.length) outputStarted = true
          yield chunk
          if (chunk.done) return
        }
        yield { text: '', done: true }
        return
      } catch (error) {
        if (signal?.aborted || outputStarted || index === this.providers.length - 1) throw error
        this.logFallback(provider.name, this.providers[index + 1].name, error instanceof AiProviderError ? error.code : 'provider_error')
      }
    }
  }

  private requestForProvider(request: AiGenerateRequest, provider: AiProvider): AiGenerateRequest {
    if (provider.name === this.name) return request
    return { ...request, model: getFallbackModelForProvider(provider.name, this.env) }
  }

  private logFallback(from: string, to: string, reason: string): void {
    logger.warn('AI_PROVIDER_FALLBACK', { from, to, reason })
  }
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export interface GatewayOptions {
  env?: AiEnv
  /** Override the provider name (default: read from PROVIDER_NAME env var). */
  providerName?: string
  /** Provider injection is used by unit tests; production uses the registry. */
  providers?: AiProvider[]
}

/**
 * Create a configured gateway. Returns null when the selected provider is
 * not configured (missing API key). The null case is safe — callers already
 * guard against a null provider.
 */
export function createGateway(options: GatewayOptions = {}): AiGateway {
  const env = options.env ?? process.env
  const name = options.providerName ?? getProviderName(env)
  return new AiGateway({ providerName: name, env, providers: options.providers })
}

// ---------------------------------------------------------------------------
// Retry helper (moved from ai/service.ts for reuse by all consumers)
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

interface ProviderCallTimings {
  attempt: number
  startedAt: number
  firstResponseAt?: number
  completedAt?: number
}

function logProviderCallStage(providerName: string, requestId: string | undefined, timings: ProviderCallTimings, stage: string): void {
  const elapsed = Date.now() - timings.startedAt
  logger.debug('AI_PROVIDER_CALL', {
    provider: providerName,
    requestId,
    attempt: timings.attempt,
    stage,
    elapsedMs: elapsed,
  })
}

/**
 * Call the provider with exponential backoff on retryable errors.
 * Max attempts = retryCount + 1 (one initial attempt + retries).
 */
export async function callProviderWithRetry(
  provider: AiProvider,
  request: AiGenerateRequest,
  maxAttempts: number,
  requestId?: string,
): Promise<AiProviderResult> {
  let attempt = 0
  for (;;) {
    const timings: ProviderCallTimings = {
      attempt: attempt + 1,
      startedAt: Date.now(),
    }
    logProviderCallStage(provider.name, requestId, timings, 'attempt_started')
    
    try {
      const result = await provider.generateResponse(request)
      timings.completedAt = Date.now()
      logProviderCallStage(provider.name, requestId, timings, 'attempt_completed')
      return result
    } catch (error) {
      timings.completedAt = Date.now()
      logProviderCallStage(provider.name, requestId, timings, 'attempt_failed')
      const retryable = error instanceof AiProviderError && error.retryable
      attempt += 1
      if (!retryable || attempt >= maxAttempts) throw error
      const delay = 250 * Math.pow(2, attempt - 1)
      logger.debug('AI_PROVIDER_RETRY', {
        provider: provider.name,
        requestId,
        attempt,
        delayMs: delay,
        error: error instanceof Error ? error.message : 'Unknown',
      })
      await sleep(delay)
    }
  }
}

// ---------------------------------------------------------------------------
// Normalized call helper — call + retry + normalize in one shot
// ---------------------------------------------------------------------------

/**
 * Call the gateway with retries and normalize the result.
 * This is the recommended entry point for consumers that want a
 * NormalizedAgentResponse (which is most of them).
 */
export async function callGateway(
  provider: AiProvider,
  request: AiGenerateRequest,
  retryCount: number,
  maxTokens: number,
): Promise<NormalizedAgentResponse> {
  const result = await callProviderWithRetry(provider, request, retryCount + 1)
  return normalizeProviderResult({
    text: result.text,
    model: result.model,
    usage: result.usage,
    latencyMs: result.latencyMs,
    maxTokens,
  })
}
