/**
 * Modular prompt assembly.
 *
 * The final system prompt is composed from separate, independently testable
 * blocks rather than one giant hardcoded string:
 *
 *   QOTAN CORE RULES
 *   + BUSINESS CONFIGURATION (agent name, tone, business instructions)
 *   + TOOL USAGE GUIDELINES (for agent mode)
 *   + RETRIEVED BUSINESS DATA (verified, tenant-scoped context)
 *
 * History and the customer's message are appended as chat turns, not folded
 * into the system prompt.
 */

import { buildBusinessInstructions, QOTAN_SYSTEM_RULES } from '@/lib/ai/rules'
import { formatBusinessContextForSystem } from '@/lib/retrieval/format'
import type { BusinessContext } from '@/lib/retrieval/types'

/**
 * Phase 6: how the agent must handle recommendations. Every rule here mirrors
 * an architectural guardrail (deterministic engines, no cost/margin in the
 * context), so this is reinforcement, not the enforcement mechanism.
 */
export const RECOMMENDATION_RULES = `RECOMMENDATION RULES:

- Recommend ONLY products that appear in the retrieved data under "Products" or "Recommendations", with their exact names and prices.
- When the "Recommendations" section is present, prefer it — those suggestions are computed deterministically from verified purchase history and carry a reason. Restate the reason when you use one.
- Never invent a recommendation, co-occurrence, "best seller" claim, or purchase frequency that is not in the retrieved data.
- Never reveal, hint at, or speculate about a product's cost price, margin, or profit. Price information is the selling price only.`

export const AGENT_TOOL_PROMPT = `You have access to tools that let you retrieve business information and perform actions. Use them proactively when you need information to answer a question. Do not guess when you can look something up.

When the business owner provides new business information naturally (e.g. "We now sell cake for 2500" or "Our delivery fee is 1500"), use the propose_knowledge_change tool to create a structured proposal. Show the owner what you understood and ask for confirmation before saving.

When the business owner asks what they should update or what information would make you more useful, use the get_business_knowledge_gaps tool to analyze their actual business knowledge state. Give specific, personalized recommendations based on what is actually missing from their business setup.

When information is genuinely missing from the business data, say so honestly. For example: "I don't have your delivery pricing yet. If you tell me your delivery areas and fees, I can use that when answering customers."

You can understand natural language — owners do not need to use special syntax. They can say things naturally like:
- "We now sell cake for 2500"
- "We're open Monday to Saturday from 9am to 7pm"
- "We deliver around Ikeja"
- "Delivery costs 1500"
- "Customers can pay by transfer or cash"
- "What else do you need to know about our business?"

All of these should be understood and handled appropriately.`

export interface SystemPromptInput {
  agentName: string
  tone: string
  instructions: string | null
  context: BusinessContext
  /** Short note about an action proposal awaiting customer confirmation. */
  pendingActionNote?: string | null
  /** Optional channel context section (Phase 4.4C), appended below the core rules. */
  channelContext?: string | null
  /** Optional UI context block for contextual questions */
  uiContextBlock?: string | null
  /** Whether the agent has tools available (agent mode). */
  agentMode?: boolean
}

export function buildSystemPrompt(input: SystemPromptInput): string {
  const sections: string[] = []

  sections.push(`You are QOTAN, the AI business assistant for ${input.context.businessName || 'this business'}. You help both the business owner and their customers.`)
  sections.push(QOTAN_SYSTEM_RULES)
  sections.push(buildBusinessInstructions({ agentName: input.agentName, tone: input.tone, instructions: input.instructions }))

  if (input.agentMode) {
    sections.push(AGENT_TOOL_PROMPT)
  }

  if (input.pendingActionNote) {
    sections.push(`## Pending action\n${input.pendingActionNote}\n\nDo not propose a new action until the customer confirms or declines this one.`)
  }
  sections.push(RECOMMENDATION_RULES)
  sections.push(formatBusinessContextForSystem(input.context))
  if (input.channelContext) {
    sections.push(`## Channel\n${input.channelContext}`)
  }
  if (input.uiContextBlock) {
    sections.push(`## UI Context\n${input.uiContextBlock}`)
  }

  return sections.join('\n\n')
}
