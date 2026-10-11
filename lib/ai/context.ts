/**
 * Agent settings normalization (Phase 4.1).
 *
 * Business knowledge context is no longer assembled here — Phase 4.2 replaced
 * `loadAgentContext` with the retrieval orchestrator in `lib/retrieval`, which
 * returns verified, live business data scoped to the caller's tenant.
 */

import type { AiAgentSettings } from '@/lib/types/database'

export interface AgentSettingsView {
  enabled: boolean
  agentName: string
  greeting: string
  tone: string
  instructions: string | null
  replyMode: 'auto' | 'approval' | 'off'
}

export const DEFAULT_AGENT_SETTINGS: AgentSettingsView = {
  enabled: true,
  agentName: 'Qotan Assistant',
  greeting: 'Hello! How can I help you today?',
  tone: 'friendly',
  instructions: null,
  replyMode: 'auto',
}

export function normalizeAgentSettings(row: AiAgentSettings | null): AgentSettingsView {
  if (!row) return DEFAULT_AGENT_SETTINGS
  return {
    enabled: row.enabled,
    agentName: row.agent_name || DEFAULT_AGENT_SETTINGS.agentName,
    greeting: row.greeting || DEFAULT_AGENT_SETTINGS.greeting,
    tone: row.tone || DEFAULT_AGENT_SETTINGS.tone,
    instructions: row.instructions,
    replyMode: row.reply_mode || DEFAULT_AGENT_SETTINGS.replyMode,
  }
}
