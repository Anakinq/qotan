/**
 * Agent tool executor — safely executes tool calls from the LLM.
 *
 * Security guarantees:
 *  - Tool context is constructed server-side with RLS-enforced clients
 *  - Manager-only tools are rejected when the caller is not a manager
 *  - Tool parameters are passed through as-is (the tool validates internally)
 *  - Tool results are serialized to strings for the LLM (no database objects leak)
 *  - Execution errors are caught and returned as tool errors (never crash the agent)
 *  - Audit logging is performed for write operations
 */

import { logger } from '@/lib/logger'
import type { AiToolCall } from '@/lib/ai/types'
import { getTool } from './registry'
import type { ToolContext, ToolResult } from './types'

const MAX_TOOL_CALLS_PER_TURN = 10

export interface ToolExecutionResult {
  toolCallId: string
  toolName: string
  result: ToolResult
  serialized: string
  durationMs: number
}

/**
 * Execute a single tool call safely.
 */
export async function executeTool(
  ctx: ToolContext,
  toolCall: AiToolCall,
): Promise<ToolExecutionResult> {
  const startedAt = Date.now()
  const { name: toolName, arguments: argsString } = toolCall.function

  const tool = getTool(toolName)
  if (!tool) {
    return {
      toolCallId: toolCall.id,
      toolName,
      result: { success: false, error: `Unknown tool: ${toolName}` },
      serialized: JSON.stringify({ error: `Unknown tool: ${toolName}` }),
      durationMs: Date.now() - startedAt,
    }
  }

  if (tool.requiresManager && !ctx.isManager) {
    return {
      toolCallId: toolCall.id,
      toolName,
      result: { success: false, error: 'This action requires manager access.' },
      serialized: JSON.stringify({ error: 'This action requires manager access.' }),
      durationMs: Date.now() - startedAt,
    }
  }

  let params: Record<string, unknown>
  try {
    params = JSON.parse(argsString) as Record<string, unknown>
  } catch {
    return {
      toolCallId: toolCall.id,
      toolName,
      result: { success: false, error: 'Invalid tool parameters.' },
      serialized: JSON.stringify({ error: 'Invalid tool parameters.' }),
      durationMs: Date.now() - startedAt,
    }
  }

  const required = tool.parameterSchema.required
  if (Array.isArray(required)) {
    for (const key of required) {
      if (params[key] === undefined || params[key] === null || (typeof params[key] === 'string' && params[key].trim() === '')) {
        return {
          toolCallId: toolCall.id,
          toolName,
          result: { success: false, error: `Missing required tool parameter: ${key}` },
          serialized: JSON.stringify({ error: `Missing required tool parameter: ${key}` }),
          durationMs: Date.now() - startedAt,
        }
      }
    }
  }

  const properties = tool.parameterSchema.properties as Record<string, { type?: string; enum?: unknown[] }> | undefined
  if (properties) {
    for (const [key, schema] of Object.entries(properties)) {
      if (!(key in params) || params[key] === undefined) continue
      if (schema.type === 'string' && typeof params[key] !== 'string') {
        return { toolCallId: toolCall.id, toolName, result: { success: false, error: `Invalid type for tool parameter: ${key}` }, serialized: JSON.stringify({ error: `Invalid type for tool parameter: ${key}` }), durationMs: Date.now() - startedAt }
      }
      if (schema.type === 'number' && typeof params[key] !== 'number') {
        return { toolCallId: toolCall.id, toolName, result: { success: false, error: `Invalid type for tool parameter: ${key}` }, serialized: JSON.stringify({ error: `Invalid type for tool parameter: ${key}` }), durationMs: Date.now() - startedAt }
      }
      if (schema.type === 'object' && (typeof params[key] !== 'object' || params[key] === null || Array.isArray(params[key]))) {
        return { toolCallId: toolCall.id, toolName, result: { success: false, error: `Invalid type for tool parameter: ${key}` }, serialized: JSON.stringify({ error: `Invalid type for tool parameter: ${key}` }), durationMs: Date.now() - startedAt }
      }
      if (schema.enum && !schema.enum.includes(params[key])) {
        return { toolCallId: toolCall.id, toolName, result: { success: false, error: `Invalid value for tool parameter: ${key}` }, serialized: JSON.stringify({ error: `Invalid value for tool parameter: ${key}` }), durationMs: Date.now() - startedAt }
      }
    }
  }

  try {
    const result = await tool.execute(ctx, params)
    const serialized = JSON.stringify(result.data ?? result.error ?? 'Tool executed.')

    logger.info('AGENT_TOOL_EXECUTED', {
      toolName,
      success: result.success,
      businessId: ctx.businessId,
      conversationId: ctx.conversationId,
      durationMs: Date.now() - startedAt,
    })

    return {
      toolCallId: toolCall.id,
      toolName,
      result,
      serialized,
      durationMs: Date.now() - startedAt,
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'

    logger.error('AGENT_TOOL_FAILED', {
      toolName,
      error: errorMessage,
      businessId: ctx.businessId,
      conversationId: ctx.conversationId,
      durationMs: Date.now() - startedAt,
    })

    return {
      toolCallId: toolCall.id,
      toolName,
      result: { success: false, error: errorMessage },
      serialized: JSON.stringify({ error: errorMessage }),
      durationMs: Date.now() - startedAt,
    }
  }
}

/**
 * Execute multiple tool calls from a single LLM response.
 * Returns results in the same order as the tool calls.
 */
export async function executeToolCalls(
  ctx: ToolContext,
  toolCalls: AiToolCall[],
): Promise<ToolExecutionResult[]> {
  if (toolCalls.length > MAX_TOOL_CALLS_PER_TURN) {
    logger.warn('AGENT_TOOL_LIMIT_EXCEEDED', {
      requested: toolCalls.length,
      limit: MAX_TOOL_CALLS_PER_TURN,
      businessId: ctx.businessId,
    })
    toolCalls = toolCalls.slice(0, MAX_TOOL_CALLS_PER_TURN)
  }

  const results: ToolExecutionResult[] = []
  for (const toolCall of toolCalls) {
    const result = await executeTool(ctx, toolCall)
    results.push(result)
  }
  return results
}
