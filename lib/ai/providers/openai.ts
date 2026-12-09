/**
 * OpenAI provider implementation.
 *
 * Server-side only. The API key is injected at construction time and never
 * leaves the server: it is not logged, not persisted, and not returned in any
 * response. The rest of Qotan depends on the AiProvider interface, so swapping
 * providers later does not touch the agent, service, or routes.
 */

import OpenAI from 'openai'

import { AiProviderError, type AiGenerateRequest, type AiProvider, type AiProviderResult, type AiStreamChunk, type AiToolCall } from '@/lib/ai/types'
import type { AiModelConfig } from '@/lib/ai/config'

interface RawToolCall {
  id?: string
  type?: string
  function?: { name?: string; arguments?: string | object }
}

function mapToolCalls(raw: unknown[] | undefined): AiToolCall[] | undefined {
  if (!raw || raw.length === 0) return undefined
  return raw
    .filter((tc): tc is RawToolCall => tc !== null && typeof tc === 'object' && 'function' in tc && (tc as RawToolCall).type === 'function')
    .map((tc) => ({
      id: tc.id ?? '',
      type: 'function' as const,
      function: {
        name: tc.function?.name ?? '',
        arguments: typeof tc.function?.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function?.arguments ?? {}),
      },
    }))
}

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
      const params: Record<string, unknown> = {
        model: request.model,
        messages: request.messages,
        temperature: request.temperature ?? this.defaults.temperature,
        ...(this.name === 'gemini'
          ? { max_tokens: request.maxTokens ?? this.defaults.maxTokens }
          : { max_completion_tokens: request.maxTokens ?? this.defaults.maxTokens }),
      }

      if (request.tools && request.tools.length > 0) {
        params.tools = request.tools
        if (request.tool_choice) params.tool_choice = request.tool_choice
      }

      const completion = await this.client.chat.completions.create(params as any, {
        timeout: request.timeoutMs ?? this.defaults.timeoutMs,
        maxRetries: this.defaults.retryCount,
      })

      const latencyMs = Date.now() - startedAt
      const resolved = completion as { choices: Array<{ message?: { content?: string | null; tool_calls?: unknown[] } }>; model: string; usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null }
      const message = resolved.choices[0]?.message

      return {
        text: message?.content ?? '',
        model: resolved.model,
        provider: this.name,
        usage: resolved.usage
          ? {
              promptTokens: resolved.usage.prompt_tokens,
              completionTokens: resolved.usage.completion_tokens,
              totalTokens: resolved.usage.total_tokens,
            }
          : null,
        latencyMs,
        toolCalls: mapToolCalls(message?.tool_calls as unknown[] | undefined),
      }
    } catch (error) {
      throw mapOpenAiError(error, this.name)
    }
  }

  async *generateStream(request: AiGenerateRequest, signal?: AbortSignal): AsyncGenerator<AiStreamChunk> {
    try {
      const params: Record<string, unknown> = {
        model: request.model,
        messages: request.messages,
        temperature: request.temperature ?? this.defaults.temperature,
        ...(this.name === 'gemini'
          ? { max_tokens: request.maxTokens ?? this.defaults.maxTokens }
          : { max_completion_tokens: request.maxTokens ?? this.defaults.maxTokens }),
        stream: true,
        stream_options: { include_usage: true },
      }

      if (request.tools && request.tools.length > 0) {
        params.tools = request.tools
        if (request.tool_choice) params.tool_choice = request.tool_choice
      }

      const stream = await this.client.chat.completions.create(params as any, {
        timeout: request.timeoutMs ?? this.defaults.timeoutMs,
        maxRetries: this.defaults.retryCount,
        signal,
      }) as unknown as AsyncIterable<{ choices: Array<{ delta?: { content?: string | null; tool_calls?: unknown[] } }>; usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null }>

      const toolCallsMap = new Map<number, { id: string; name: string; arguments: string }>()

      for await (const chunk of stream) {
        if (signal?.aborted) break
        const delta = chunk.choices[0]?.delta

        const text = delta?.content ?? ''
        if (text) yield { text, done: false }

        if (delta?.tool_calls) {
          for (const tc of delta.tool_calls as Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>) {
            const idx = tc.index ?? 0
            if (!toolCallsMap.has(idx)) {
              toolCallsMap.set(idx, { id: tc.id ?? `call_${idx}`, name: '', arguments: '' })
            }
            const existing = toolCallsMap.get(idx)!
            if (tc.id) existing.id = tc.id
            if (tc.function?.name) existing.name = tc.function.name
            if (tc.function?.arguments) existing.arguments += tc.function.arguments
          }
        }
      }

      if (toolCallsMap.size > 0) {
        const toolCalls: AiToolCall[] = Array.from(toolCallsMap.values()).map((tc) => ({
          id: tc.id,
          type: 'function' as const,
          function: { name: tc.name, arguments: tc.arguments },
        }))
        yield { text: '', done: false, toolCalls }
      }

      yield { text: '', done: true }
    } catch (error) {
      throw mapOpenAiError(error, this.name)
    }
  }
}

export function mapOpenAiError(error: unknown, providerName = 'openai'): AiProviderError {
  const providerLabel = providerName === 'openrouter' ? 'OpenRouter' : providerName === 'gemini' ? 'Gemini' : 'OpenAI'
  if (error instanceof OpenAI.APIConnectionTimeoutError) {
    return new AiProviderError('timeout', `${providerLabel} request timed out`, { cause: error })
  }

  if (error instanceof OpenAI.APIUserAbortError) {
    return new AiProviderError('timeout', `${providerLabel} request aborted`, { cause: error })
  }

  if (error instanceof OpenAI.APIConnectionError) {
    return new AiProviderError('unavailable', `${providerLabel} connection failed`, { cause: error, retryable: true })
  }

  if (error instanceof OpenAI.AuthenticationError || error instanceof OpenAI.PermissionDeniedError) {
    return new AiProviderError('configuration', `${providerLabel} rejected the configured API key`, { cause: error, retryable: false })
  }

  if (error instanceof OpenAI.RateLimitError) {
    return new AiProviderError('rate_limit', `${providerLabel} rate limit reached`, { cause: error, retryable: true })
  }

  if (error instanceof OpenAI.InternalServerError) {
    return new AiProviderError('unavailable', `${providerLabel} server error`, { cause: error, retryable: true })
  }

  if (error instanceof OpenAI.BadRequestError || error instanceof OpenAI.UnprocessableEntityError) {
    return new AiProviderError('invalid_request', `${providerLabel} rejected the request payload`, { cause: error, retryable: false })
  }

  if (error instanceof OpenAI.APIError) {
    const status = error.status
    if (status === 429) {
      return new AiProviderError('rate_limit', `${providerLabel} rate limit reached`, { cause: error, retryable: true })
    }
    if (status && status >= 500) {
      return new AiProviderError('unavailable', `${providerLabel} server error`, { cause: error, retryable: true })
    }
  }

  return new AiProviderError('internal', `${providerLabel} request failed unexpectedly`, { cause: error, retryable: false })
}
