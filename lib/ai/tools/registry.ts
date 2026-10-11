/**
 * Agent tool registry — the centralized catalog of all tools available to the
 * QOTAN agent. Tools are registered at module load time and provide typed
 * definitions for the LLM plus server-side execution functions.
 *
 * Security: Every tool receives a ToolContext with RLS-enforced Supabase clients
 * and the authenticated business scope. Tools never receive raw SQL access,
 * service-role credentials, or unrestricted database mutation capability.
 */

import type { AiToolDefinition } from '@/lib/ai/types'
import type { ToolDefinition, ToolCategory } from './types'

import { getBusinessKnowledgeGaps } from './implementations/business-knowledge-gaps'
import { getBusinessOverview } from './implementations/business-overview'
import { listProducts, searchProductsTool } from './implementations/products'
import { getBusinessHours } from './implementations/hours'
import { getDeliveryInformation } from './implementations/delivery'
import { getPaymentMethods } from './implementations/payment'
import { createPaymentLinkTool } from './implementations/payment-link'
import { getPolicies } from './implementations/policies'
import { getFaqs } from './implementations/faqs'
import { getOrderStatus } from './implementations/orders'
import { proposeKnowledgeChange } from './implementations/propose-knowledge'
import { handoverToHuman } from './implementations/handover'
import { getStockStatus } from './implementations/stock'
import { searchCustomers } from './implementations/customers'
import { getBusinessProfile } from './implementations/profile'

const toolRegistry = new Map<string, ToolDefinition>()

function registerTool(tool: ToolDefinition): void {
  toolRegistry.set(tool.name, tool)
}

// Register all tools
registerTool(getBusinessKnowledgeGaps)
registerTool(getBusinessOverview)
registerTool(listProducts)
registerTool(searchProductsTool)
registerTool(getBusinessHours)
registerTool(getDeliveryInformation)
registerTool(getPaymentMethods)
registerTool(createPaymentLinkTool)
registerTool(getPolicies)
registerTool(getFaqs)
registerTool(getOrderStatus)
registerTool(getStockStatus)
registerTool(searchCustomers)
registerTool(getBusinessProfile)
registerTool(proposeKnowledgeChange)
registerTool(handoverToHuman)

/**
 * Get all tool definitions formatted for the AI provider.
 */
export function getToolDefinitions(): AiToolDefinition[] {
  return Array.from(toolRegistry.values()).map((tool) => ({
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameterSchema,
    },
  }))
}

/**
 * Get tools filtered by category or role requirements.
 */
export function getToolsForContext(isManager: boolean): AiToolDefinition[] {
  return Array.from(toolRegistry.values())
    .filter((tool) => !tool.requiresManager || isManager)
    .map((tool) => ({
      type: 'function' as const,
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameterSchema,
      },
    }))
}

/**
 * Get a specific tool by name.
 */
export function getTool(name: string): ToolDefinition | undefined {
  return toolRegistry.get(name)
}

/**
 * Get all registered tool names.
 */
export function getToolNames(): string[] {
  return Array.from(toolRegistry.keys())
}

/**
 * Get tool definitions grouped by category.
 */
export function getToolsByCategory(): Record<ToolCategory, ToolDefinition[]> {
  const grouped: Record<ToolCategory, ToolDefinition[]> = {
    business: [],
    products: [],
    inventory: [],
    orders: [],
    customers: [],
    operations: [],
    knowledge: [],
    human: [],
  }
  for (const tool of toolRegistry.values()) {
    grouped[tool.category].push(tool)
  }
  return grouped
}
