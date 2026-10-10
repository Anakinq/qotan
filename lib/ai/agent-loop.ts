/**
 * Agent loop — the core reasoning loop for the QOTAN agent.
 *
 * This module implements the tool-calling loop:
 *   1. Send user message + conversation history + tools to the LLM
 *   2. If the LLM responds with tool calls, execute them
 *   3. Feed tool results back to the LLM
 *   4. Repeat until the LLM produces a final text response (no more tool calls)
 *   5. Enforce maximum iterations to prevent infinite loops
 *
 * The LLM never receives unrestricted database access. It can only request
 * tool calls, which are executed server-side with full tenant isolation.
 *
 * If the provider does not support tool calling, the loop falls back to a
 * single-shot text generation (backward compatible).
 */

import type { AiProvider, AiGenerateRequest, AiChatMessage, AiRole } from '@/lib/ai/types'
import type { AiModelConfig } from '@/lib/ai/config'
import { logger } from '@/lib/logger'
import { callProviderWithRetry } from '@/lib/ai/gateway'

import { getToolsForContext } from './tools/registry'
import { executeToolCalls } from './tools/executor'
import type { ToolContext } from './tools/types'

const MAX_AGENT_ITERATIONS = 6
const MAX_TOTAL_TOOL_CALLS = 15

export interface AgentLoopInput {
  provider: AiProvider
  modelConfig: AiModelConfig
  systemPrompt: string
  history: AiChatMessage[]
  userMessage: string
  toolContext: ToolContext
  isManager: boolean
  /** Whether tools are available (provider supports function calling). */
  toolsEnabled?: boolean
}

export interface AgentLoopResult {
  text: string
  model: string
  toolCallsMade: number
  toolNames: string[]
  iterations: number
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number } | null
  latencyMs: number
}

/**
 * Build the initial message array for the LLM.
 */
function buildMessages(
  systemPrompt: string,
  history: AiChatMessage[],
  userMessage: string,
): AiChatMessage[] {
  const messages: AiChatMessage[] = [
    { role: 'system', content: systemPrompt },
  ]

  for (const turn of history) {
    messages.push({ role: turn.role, content: turn.content })
  }

  messages.push({ role: 'user', content: userMessage })
  return messages
}

/**
 * Run the agent loop. Sends the user message to the LLM, executes any tool
 * calls, feeds results back, and repeats until the LLM produces a final text
 * response.
 */
export async function runAgentLoop(input: AgentLoopInput): Promise<AgentLoopResult> {
  const startedAt = Date.now()
  const { provider, modelConfig, systemPrompt, history, userMessage, toolContext, isManager, toolsEnabled = true } = input

  const messages = buildMessages(systemPrompt, history, userMessage)
  const tools = toolsEnabled ? getToolsForContext(isManager) : []

  let iterations = 0
  let totalToolCalls = 0
  const allToolNames: string[] = []
  let lastText = ''
  let lastUsage: AgentLoopResult['usage'] = null

  for (let i = 0; i < MAX_AGENT_ITERATIONS; i++) {
    iterations = i + 1

    const request: AiGenerateRequest = {
      model: modelConfig.model,
      messages,
      temperature: modelConfig.temperature,
      maxTokens: modelConfig.maxTokens,
      timeoutMs: modelConfig.timeoutMs,
      ...(tools.length > 0 ? { tools, tool_choice: 'auto' as const } : {}),
    }

    logger.debug('AGENT_LOOP_ITERATION', {
      iteration: iterations,
      messageCount: messages.length,
      toolsAvailable: tools.length,
      businessId: toolContext.businessId,
    })

    const result = await callProviderWithRetry(provider, request, modelConfig.retryCount + 1)

    lastText = result.text
    lastUsage = result.usage ?? null

    // If no tool calls, we're done — the LLM produced a final text response
    if (!result.toolCalls || result.toolCalls.length === 0) {
      break
    }

    // Enforce total tool call limit
    totalToolCalls += result.toolCalls.length
    if (totalToolCalls > MAX_TOTAL_TOOL_CALLS) {
      logger.warn('AGENT_LOOP_TOOL_LIMIT_EXCEEDED', {
        totalToolCalls,
        limit: MAX_TOTAL_TOOL_CALLS,
        businessId: toolContext.businessId,
      })
      // Stop the loop — the LLM has already produced text, use it
      break
    }

    // Append the assistant message with tool calls to the conversation
    messages.push({
      role: 'assistant',
      content: result.text || '',
      tool_calls: result.toolCalls,
    })

    // Execute tool calls
    const toolResults = await executeToolCalls(toolContext, result.toolCalls)

    // Track tool usage
    for (const tr of toolResults) {
      allToolNames.push(tr.toolName)
    }

    // Append tool results as messages
    for (const tr of toolResults) {
      messages.push({
        role: 'tool' as AiRole,
        content: tr.serialized,
        tool_call_id: tr.toolCallId,
      })
    }

    logger.debug('AGENT_LOOP_TOOLS_EXECUTED', {
      iteration: iterations,
      toolsExecuted: toolResults.length,
      toolNames: toolResults.map((tr) => tr.toolName),
      businessId: toolContext.businessId,
    })
  }

  return {
    text: lastText,
    model: modelConfig.model,
    toolCallsMade: totalToolCalls,
    toolNames: allToolNames,
    iterations,
    usage: lastUsage,
    latencyMs: Date.now() - startedAt,
  }
}
