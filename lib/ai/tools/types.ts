/**
 * Agent tool system — types and context for safe, tenant-isolated tool execution.
 *
 * Tools are the controlled interface between the AI agent and the application.
 * The LLM never receives direct database access. It requests a tool call;
 * the server validates authorization, enforces tenant isolation, executes the
 * operation, and returns the result.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiToolDefinition } from '@/lib/ai/types'

/**
 * Execution context passed to every tool. Contains only what the tool needs —
 * never raw credentials or unrestricted database access.
 */
export interface ToolContext {
  supabase: SupabaseClient
  admin: SupabaseClient
  businessId: string
  conversationId: string
  customerId: string | null
  userId: string | null
  isManager: boolean
}

export type ToolCategory = 'business' | 'products' | 'inventory' | 'orders' | 'customers' | 'operations' | 'knowledge' | 'human'

export interface ToolDefinition {
  name: string
  description: string
  category: ToolCategory
  /** Whether this tool requires manager (owner/admin) access. */
  requiresManager: boolean
  /** The JSON Schema for the tool's parameters. */
  parameterSchema: AiToolDefinition['function']['parameters']
  /** The actual execution function. */
  execute: (ctx: ToolContext, params: Record<string, unknown>) => Promise<ToolResult>
}

export interface ToolResult {
  success: boolean
  data?: unknown
  error?: string
}
