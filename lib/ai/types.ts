/**
 * AI provider abstraction — the internal contract every model provider must
 * implement. Qotan application code depends only on this interface, never on a
 * provider SDK directly, so a future provider swap does not rewrite the agent.
 */

export type AiRole = 'system' | 'user' | 'assistant' | 'tool'

export interface AiChatMessage {
  role: AiRole
  content: string
}

export interface AiGenerateRequest {
  model: string
  messages: AiChatMessage[]
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
}

export interface AiUsage {
  promptTokens?: number
  completionTokens?: number
  totalTokens?: number
}

export interface AiProviderResult {
  text: string
  model: string
  usage?: AiUsage | null
  latencyMs: number
}

export type AiProviderErrorCode =
  | 'configuration'
  | 'timeout'
  | 'rate_limit'
  | 'invalid_request'
  | 'unavailable'
  | 'internal'

export class AiProviderError extends Error {
  readonly code: AiProviderErrorCode
  readonly retryable: boolean

  constructor(code: AiProviderErrorCode, message: string, options?: { cause?: unknown; retryable?: boolean }) {
    super(message)
    this.name = 'AiProviderError'
    this.code = code
    this.retryable = options?.retryable ?? (code === 'rate_limit' || code === 'timeout' || code === 'unavailable')
    if (options?.cause) {
      this.cause = options.cause
    }
  }
}

export interface AiStreamChunk {
  text: string
  done: boolean
}

export interface AiProvider {
  readonly name: string
  generateResponse(request: AiGenerateRequest): Promise<AiProviderResult>
  /**
   * Optional streaming. When implemented, yields chunks as they arrive.
   * Consumer accumulates text and handles done=true as terminal chunk.
   */
  generateStream?(request: AiGenerateRequest, signal?: AbortSignal): AsyncGenerator<AiStreamChunk>
}
