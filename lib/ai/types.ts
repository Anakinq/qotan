/**
 * AI provider abstraction — the internal contract every model provider must
 * implement. Qotan application code depends only on this interface, never on a
 * provider SDK directly, so a future provider swap does not rewrite the agent.
 */

export type AiRole = 'system' | 'user' | 'assistant' | 'tool'

export interface AiChatMessage {
  role: AiRole
  content: string
  tool_call_id?: string
  tool_calls?: AiToolCall[]
}

// ---------------------------------------------------------------------------
// Tool / Function calling types
// ---------------------------------------------------------------------------

export interface AiToolParameterProperty {
  type: string
  description?: string
  enum?: string[]
  items?: { type: string }
  properties?: Record<string, AiToolParameterProperty>
  required?: string[]
}

export interface AiToolParameterSchema {
  type: 'object'
  properties: Record<string, AiToolParameterProperty>
  required?: string[]
}

export interface AiToolDefinition {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: AiToolParameterSchema
  }
}

export interface AiToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

export interface AiToolResult {
  tool_call_id: string
  content: string
}

export interface AiGenerateRequest {
  model: string
  messages: AiChatMessage[]
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
  tools?: AiToolDefinition[]
  tool_choice?: 'auto' | 'none' | { type: 'function'; function: { name: string } }
}

export interface AiUsage {
  promptTokens?: number
  completionTokens?: number
  totalTokens?: number
}

export interface AiProviderResult {
  text: string
  model: string
  /** Provider that produced this response (may differ from the configured primary after failover). */
  provider?: string
  usage?: AiUsage | null
  latencyMs: number
  toolCalls?: AiToolCall[]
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
  toolCalls?: AiToolCall[]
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
