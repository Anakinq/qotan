/**
 * OpenAI provider implementation.
 *
 * Server-side only. The API key is injected at construction time and never
 * leaves the server: it is not logged, not persisted, and not returned in any
 * response. The rest of Qotan depends on the AiProvider interface, so swapping
 * providers later does not touch the agent, service, or routes.
 */

import OpenAI from 'openai'
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions'

import { AiProviderError, type AiGenerateRequest, type AiProvider, type AiProviderResult, type AiStreamChunk } from '@/lib/ai/types'
import type { AiModelConfig } from '@/lib/ai/config'

export class OpenAiProvider implements AiProvider {
  readonly name: string

  private readonly client: OpenAI
  private readonly defaults: { temperature: number; maxTokens: number; timeoutMs: number; retryCount: number }

  constructor(options: { apiKey: string; config: AiModelConfig; baseUrl?: string; name?: string }) {
    this.name = options.name ?? 'openai'
    this.client = new OpenAI({
      apiKey: options.apiKey,
      ...(options.baseUrl ? { baseURL: options.baseUrl } : {}),
    })
    this.defaults = {
      temperature: options.config.temperature,
      maxTokens: options.config.maxTokens,
      timeoutMs: options.config.timeoutMs,
      retryCount: options.config.retryCount,
    }
  }

  async generateResponse(request: AiGenerateRequest): Promise<AiProviderResult> {
    const startedAt = Date.now()

    try {
      const completion = await this.client.chat.completions.create(
        {
          model: request.model,
          messages: request.messages as ChatCompletionMessageParam[],
          temperature: request.temperature ?? this.defaults.temperature,
          max_completion_tokens: request.maxTokens ?? this.defaults.maxTokens,
        },
        {
          timeout: request.timeoutMs ?? this.defaults.timeoutMs,
          maxRetries: this.defaults.retryCount,
        },
      )

      const latencyMs = Date.now() - startedAt

      return {
        text: completion.choices[0]?.message?.content ?? '',
        model: completion.model,
        usage: completion.usage
          ? {
              promptTokens: completion.usage.prompt_tokens,
              completionTokens: completion.usage.completion_tokens,
              totalTokens: completion.usage.total_tokens,
            }
          : null,
        latencyMs,
      }
    } catch (error) {
      throw mapOpenAiError(error)
    }
  }

  async *generateStream(request: AiGenerateRequest, signal?: AbortSignal): AsyncGenerator<AiStreamChunk> {
    try {
      const stream = await this.client.chat.completions.create(
        {
          model: request.model,
          messages: request.messages as ChatCompletionMessageParam[],
          temperature: request.temperature ?? this.defaults.temperature,
          max_completion_tokens: request.maxTokens ?? this.defaults.maxTokens,
          stream: true,
        },
        {
          timeout: request.timeoutMs ?? this.defaults.timeoutMs,
          maxRetries: this.defaults.retryCount,
          signal,
        },
      )

      for await (const chunk of stream) {
        if (signal?.aborted) break
        const text = chunk.choices[0]?.delta?.content ?? ''
        if (text) yield { text, done: false }
      }
      yield { text: '', done: true }
    } catch (error) {
      throw mapOpenAiError(error)
    }
  }
}

export function mapOpenAiError(error: unknown): AiProviderError {
  if (error instanceof OpenAI.APIConnectionTimeoutError) {
    return new AiProviderError('timeout', 'OpenAI request timed out', { cause: error })
  }

  if (error instanceof OpenAI.APIUserAbortError) {
    return new AiProviderError('timeout', 'OpenAI request aborted', { cause: error })
  }

  if (error instanceof OpenAI.APIConnectionError) {
    return new AiProviderError('unavailable', 'OpenAI connection failed', { cause: error, retryable: true })
  }

  if (error instanceof OpenAI.AuthenticationError || error instanceof OpenAI.PermissionDeniedError) {
    return new AiProviderError('configuration', 'OpenAI rejected the configured API key', { cause: error, retryable: false })
  }

  if (error instanceof OpenAI.RateLimitError) {
    return new AiProviderError('rate_limit', 'OpenAI rate limit reached', { cause: error, retryable: true })
  }

  if (error instanceof OpenAI.InternalServerError) {
    return new AiProviderError('unavailable', 'OpenAI server error', { cause: error, retryable: true })
  }

  if (error instanceof OpenAI.BadRequestError || error instanceof OpenAI.UnprocessableEntityError) {
    return new AiProviderError('invalid_request', 'OpenAI rejected the request payload', { cause: error, retryable: false })
  }

  if (error instanceof OpenAI.APIError) {
    const status = error.status
    if (status === 429) {
      return new AiProviderError('rate_limit', 'OpenAI rate limit reached', { cause: error, retryable: true })
    }
    if (status && status >= 500) {
      return new AiProviderError('unavailable', 'OpenAI server error', { cause: error, retryable: true })
    }
  }

  return new AiProviderError('internal', 'OpenAI request failed unexpectedly', { cause: error, retryable: false })
}
