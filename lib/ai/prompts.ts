/**
 * Modular prompt assembly.
 *
 * The final system prompt is composed from separate, independently testable
 * blocks rather than one giant hardcoded string:
 *
 *   QOTAN CORE RULES
 *   + BUSINESS CONFIGURATION (agent name, tone, business instructions)
 *   + RETRIEVED BUSINESS DATA (verified, tenant-scoped context)
 *
 * History and the customer's message are appended as chat turns, not folded
 * into the system prompt.
 */

import { buildBusinessInstructions, QOTAN_SYSTEM_RULES } from '@/lib/ai/rules'
import { formatBusinessContextForSystem } from '@/lib/retrieval/format'
import type { BusinessContext } from '@/lib/retrieval/types'

export interface SystemPromptInput {
  agentName: string
  tone: string
  instructions: string | null
  context: BusinessContext
  /** Short note about an action proposal awaiting customer confirmation. */
  pendingActionNote?: string | null
  /** Optional channel context section (Phase 4.4C), appended below the core rules. */
  channelContext?: string | null
}

export function buildSystemPrompt(input: SystemPromptInput): string {
  const sections: string[] = []

  sections.push(`You are the AI customer assistant for ${input.context.businessName || 'this business'}.`)
  sections.push(QOTAN_SYSTEM_RULES)
  sections.push(buildBusinessInstructions({ agentName: input.agentName, tone: input.tone, instructions: input.instructions }))
  if (input.pendingActionNote) {
    sections.push(`## Pending action\n${input.pendingActionNote}\n\nDo not propose a new action until the customer confirms or declines this one.`)
  }
  sections.push(formatBusinessContextForSystem(input.context))
  if (input.channelContext) {
    sections.push(`## Channel\n${input.channelContext}`)
  }

  return sections.join('\n\n')
}
