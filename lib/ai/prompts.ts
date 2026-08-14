/**
 * Modular prompt assembly.
 *
 * The final system prompt is composed from separate, independently testable
 * blocks rather than one giant hardcoded string:
 *
 *   QOTAN CORE RULES
 *   + BUSINESS CONFIGURATION (agent name, tone, business instructions)
 *   + CURRENT BUSINESS CONTEXT (profile facts, hours, knowledge surfaces)
 *
 * History and the customer's message are appended as chat turns, not folded
 * into the system prompt.
 */

import { buildBusinessInstructions, QOTAN_SYSTEM_RULES } from '@/lib/ai/rules'
import type { AgentContextFacts } from '@/lib/ai/context'

export interface SystemPromptInput {
  businessName: string | null
  agentName: string
  tone: string
  instructions: string | null
  facts: AgentContextFacts
}

export function buildSystemPrompt(input: SystemPromptInput): string {
  const sections: string[] = []

  sections.push(`You are the AI customer assistant for ${input.businessName ?? 'this business'}.`)
  sections.push(QOTAN_SYSTEM_RULES)
  sections.push(buildBusinessInstructions({ agentName: input.agentName, tone: input.tone, instructions: input.instructions }))
  sections.push('CURRENT BUSINESS CONTEXT (facts the business has authorized you to know):')
  sections.push(formatContextFacts(input.facts))

  return sections.join('\n\n')
}

export function formatContextFacts(facts: AgentContextFacts): string {
  const lines: string[] = []

  if (facts.profile?.description) {
    lines.push(`About: ${facts.profile.description}`)
  }

  const contact: string[] = []
  if (facts.profile?.phone) contact.push(`phone ${facts.profile.phone}`)
  if (facts.profile?.email) contact.push(`email ${facts.profile.email}`)
  if (facts.profile?.address) contact.push(`address ${facts.profile.address}`)
  if (contact.length > 0) {
    lines.push(`Business contact: ${contact.join('; ')}`)
  }

  if (facts.openStatus) {
    lines.push(
      facts.openStatus.ok
        ? `Currently ${facts.openStatus.open ? 'OPEN' : 'CLOSED'} (${facts.openStatus.day_closed ? 'closed today' : ''} ${facts.openStatus.period ? `${facts.openStatus.period.open_time}–${facts.openStatus.period.close_time}` : ''}).`.replace(/\s+/g, ' ').trim()
        : `Open status unavailable for this business.`,
    )
  }

  if (facts.faqs.length > 0) {
    lines.push('Common questions:')
    for (const faq of facts.faqs) {
      lines.push(`- Q: ${faq.question}\n  A: ${faq.answer}`)
    }
  }

  if (facts.policies.length > 0) {
    lines.push('Business policies:')
    for (const policy of facts.policies) {
      lines.push(`- ${policy.title} (${policy.type}): ${policy.content}`)
    }
  }

  if (facts.faqs.length === 0 && facts.policies.length === 0 && !facts.profile?.description) {
    lines.push('No additional business knowledge is available. Answer general questions or ask for clarification.')
  }

  return lines.join('\n')
}
