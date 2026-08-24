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
  type AiEnv,
  type AiModelConfig,
} from '@/lib/ai/config'
import { normalizeProviderResult, type NormalizedAgentResponse } from '@/lib/ai/normalize'
import { createProviderByName } from '@/lib/ai/providers'
import { AiProviderError, type AiGenerateRequest, type AiProvider, type AiProviderResult } from '@/lib/ai/types'
import { logger } from '@/lib/logger'

// ---------------------------------------------------------------------------
// Gateway (implements AiProvider for seamless drop-in)
// ---------------------------------------------------------------------------

export class AiGateway implements AiProvider {
  readonly name: string
  private readonly inner: AiProvider | null
  private readonly defaults: AiModelConfig

  constructor(options: { providerName: string; env?: AiEnv }) {
    this.name = options.providerName
    this.defaults = getAiModelConfig(options.env)
    this.inner = createProviderByName(options.providerName, options.env)
  }

  /** True when the underlying provider is configured and available. */
  get available(): boolean {
    return this.inner !== null
  }

  async generateResponse(request: AiGenerateRequest): Promise<AiProviderResult> {
    if (!this.inner) {
      throw new AiProviderError('configuration', `AI provider '${this.name}' is not configured`, { retryable: false })
    }
    return this.inner.generateResponse(request)
  }

  async *generateStream(request: AiGenerateRequest, signal?: AbortSignal): AsyncGenerator<{ text: string; done: boolean }> {
    if (!this.inner) {
      throw new AiProviderError('configuration', `AI provider '${this.name}' is not configured`, { retryable: false })
    }
    if (!this.inner.generateStream) {
      // Fallback: single chunk
      const result = await this.inner.generateResponse(request)
      yield { text: result.text, done: false }
      yield { text: '', done: true }
      return
    }
    yield* this.inner.generateStream(request, signal)
  }
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export interface GatewayOptions {
  env?: AiEnv
  /** Override the provider name (default: read from PROVIDER_NAME env var). */
  providerName?: string
}

/**
 * Create a configured gateway. Returns null when the selected provider is
 * not configured (missing API key). The null case is safe — callers already
 * guard against a null provider.
 */
export function createGateway(options: GatewayOptions = {}): AiGateway {
  const env = options.env ?? process.env
  const name = options.providerName ?? getProviderName(env)
  return new AiGateway({ providerName: name, env })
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
