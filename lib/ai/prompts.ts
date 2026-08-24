/**
 * Modular prompt assembly.
 *
 * The final system prompt is composed from separate, independently testable
 * blocks rather than one giant hardcoded string:
 *
 *   QOTAN CORE RULES
 *   + BUSINESS CONFIGURATION (agent name, tone, business instructions)
 *   + PHASE 6 RECOMMENDATION RULES (grounding, no fabrication, no cost)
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
export const RECOMMENDATION_RULES = `RECOMMENDATION RULES (Phase 6):

- Recommend ONLY products that appear in the retrieved data under "Products" or "Recommendations", with their exact names and prices.
- When the "Recommendations" section is present, prefer it — those suggestions are computed deterministically from verified purchase history and carry a reason. Restate the reason when you use one.
- Never invent a recommendation, co-occurrence, "best seller" claim, or purchase frequency that is not in the retrieved data. If there is no recommendation and no product to point to, say so and offer to check again.
- Never reveal, hint at, or speculate about a product's cost price, margin, or profit. Price information is the selling price only.
- For "anything cheaper / an alternative" requests, point to retrieved products that are verifiably less expensive; if none exist in the retrieved data, say so.`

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
}

export function buildSystemPrompt(input: SystemPromptInput): string {
  const sections: string[] = []

  sections.push(`You are the AI customer assistant for ${input.context.businessName || 'this business'}.`)
  sections.push(QOTAN_SYSTEM_RULES)
  sections.push(buildBusinessInstructions({ agentName: input.agentName, tone: input.tone, instructions: input.instructions }))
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
