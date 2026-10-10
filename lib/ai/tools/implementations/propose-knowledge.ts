/**
 * Tool: propose_knowledge_change
 *
 * Proposes a business knowledge change. The agent uses this when it identifies
 * new business information from the conversation. The change is NOT applied
 * immediately — it creates a proposal that must be confirmed by the business
 * owner before being persisted to the database.
 *
 * This replaces the old regex-based isTeachingInstruction() system with a
 * general AI-driven approach where the model can propose any knowledge change.
 *
 * Manager-only: only business owners/admins can propose changes.
 */

import type { ToolDefinition, ToolContext, ToolResult } from '../types'
import type { KnowledgeArea } from '@/lib/teach/types'

const VALID_AREAS: KnowledgeArea[] = ['products', 'prices', 'inventory', 'hours', 'location', 'delivery', 'payment', 'faqs', 'policies']
const VALID_OPERATIONS = ['create', 'update', 'delete']

async function execute(ctx: ToolContext, params: Record<string, unknown>): Promise<ToolResult> {
  if (!ctx.isManager) {
    return { success: false, error: 'Only business owners or admins can propose knowledge changes.' }
  }

  const area = String(params.knowledge_area || '')
  const operation = String(params.operation || '')
  const targetName = String(params.target_name || '')
  const fields = (typeof params.fields === 'object' && params.fields !== null ? params.fields : {}) as Record<string, unknown>
  const explanation = String(params.explanation || '')

  if (!VALID_AREAS.includes(area as KnowledgeArea)) {
    return { success: false, error: `Invalid knowledge area. Must be one of: ${VALID_AREAS.join(', ')}` }
  }
  if (!VALID_OPERATIONS.includes(operation)) {
    return { success: false, error: `Invalid operation. Must be one of: ${VALID_OPERATIONS.join(', ')}` }
  }
  if (!targetName.trim()) {
    return { success: false, error: 'target_name is required.' }
  }
  if (!explanation.trim()) {
    return { success: false, error: 'explanation is required.' }
  }

  // Import the teach service to create the proposal
  const { createKnowledgeProposal } = await import('@/lib/teach/service')

  // Build a natural language instruction from the structured data for the teach parser
  // This feeds into the existing teach pipeline which handles validation and proposal creation
  const teachMessage = buildTeachMessage(area as KnowledgeArea, operation, targetName, fields)

  const result = await createKnowledgeProposal(
    {
      supabase: ctx.supabase,
      admin: ctx.admin,
      businessId: ctx.businessId,
      userId: ctx.userId!,
      conversationId: ctx.conversationId,
    },
    teachMessage,
  )

  if (result.ok) {
    return {
      success: true,
      data: {
        proposalCreated: true,
        message: result.message,
        area,
        operation,
        targetName,
        explanation,
      },
    }
  }

  return {
    success: false,
    error: result.error,
  }
}

function buildTeachMessage(area: KnowledgeArea, operation: string, targetName: string, fields: Record<string, unknown>): string {
  // Build a natural language message that the teach parser can handle
  switch (area) {
    case 'products':
      if (operation === 'create') {
        const price = fields.price ? ` for ${fields.currency === 'NGN' ? '₦' : ''}${fields.price}` : ''
        return `We now sell ${targetName}${price}`
      }
      if (operation === 'delete') return `We no longer sell ${targetName}`
      return `Update product ${targetName}: ${JSON.stringify(fields)}`

    case 'prices': {
      const price = fields.price
      return `Change price of ${targetName} to ${fields.currency === 'NGN' ? '₦' : ''}${price}`
    }

    case 'inventory': {
      if (fields.quantity !== undefined) return `Set ${targetName} stock to ${fields.quantity}`
      if (fields.delta !== undefined) return `Add ${fields.delta} to ${targetName} inventory`
      return `Update inventory for ${targetName}: ${JSON.stringify(fields)}`
    }

    case 'hours':
      if (fields.is_closed) return `We are closed on ${targetName}`
      if (fields.open_time && fields.close_time) return `We open at ${fields.open_time} and close at ${fields.close_time}`
      if (fields.close_time) return `We close at ${fields.close_time}`
      if (fields.open_time) return `We open at ${fields.open_time}`
      return `Update hours: ${targetName} ${JSON.stringify(fields)}`

    case 'location':
      return `Our address is ${fields.address || targetName}`

    case 'delivery':
      if (fields.zones) return `We deliver to ${(fields.zones as string[]).join(', ')}`
      if (fields.delivery_fee !== undefined) return `Delivery fee is ${fields.delivery_fee}`
      return `Update delivery: ${JSON.stringify(fields)}`

    case 'payment':
      if (fields.accepted_methods) return `We accept ${(fields.accepted_methods as string[]).join(' and ')}`
      return `Update payment: ${JSON.stringify(fields)}`

    case 'faqs':
      return `Customers should know that ${fields.answer || targetName}`

    case 'policies':
      return `Our ${fields.type || 'return'} policy is now: ${fields.content || targetName}`

    default:
      return `Update ${area}: ${targetName} ${JSON.stringify(fields)}`
  }
}

export const proposeKnowledgeChange: ToolDefinition = {
  name: 'propose_knowledge_change',
  description: 'Proposes a change to the business knowledge (products, prices, inventory, hours, location, delivery, payment, FAQs, policies). This creates a proposal that must be confirmed before being saved. Use this when the business owner provides new information about their business. Manager-only.',
  category: 'knowledge',
  requiresManager: true,
  parameterSchema: {
    type: 'object',
    properties: {
      knowledge_area: {
        type: 'string',
        description: 'The area of business knowledge to update',
        enum: ['products', 'prices', 'inventory', 'hours', 'location', 'delivery', 'payment', 'faqs', 'policies'],
      },
      operation: {
        type: 'string',
        description: 'The operation to perform',
        enum: ['create', 'update', 'delete'],
      },
      target_name: {
        type: 'string',
        description: 'Human-readable name of the target (e.g. product name, "business hours", "payment methods")',
      },
      fields: {
        type: 'object',
        description: 'The fields to set. Varies by knowledge_area: products: {name, price, currency, description}; prices: {price, currency}; inventory: {quantity, delta}; hours: {day_of_week, open_time, close_time, is_closed}; location: {address, city, phone, email}; delivery: {delivery_available, delivery_fee, zones}; payment: {accepted_methods}; faqs: {question, answer}; policies: {type, title, content}',
        properties: {},
      },
      explanation: {
        type: 'string',
        description: 'Clear human-readable explanation of what this change does',
      },
    },
    required: ['knowledge_area', 'operation', 'target_name', 'fields', 'explanation'],
  },
  execute,
}
