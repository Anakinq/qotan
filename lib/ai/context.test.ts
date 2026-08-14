import { describe, expect, it } from 'vitest'

import { DEFAULT_AGENT_SETTINGS, normalizeAgentSettings } from '@/lib/ai/context'
import type { AiAgentSettings } from '@/lib/types/database'

describe('agent settings normalization', () => {
  it('applies defaults when no settings row exists', () => {
    expect(normalizeAgentSettings(null)).toEqual(DEFAULT_AGENT_SETTINGS)
    expect(DEFAULT_AGENT_SETTINGS.enabled).toBe(true)
    expect(DEFAULT_AGENT_SETTINGS.agentName).toBe('Qotan Assistant')
  })

  it('maps a stored row and falls back field-by-field', () => {
    const row = {
      id: 's1',
      business_id: 'b-1',
      enabled: false,
      agent_name: '',
      greeting: '',
      tone: '',
      instructions: 'Talk about the shop.',
      created_at: '',
      updated_at: '',
    } as AiAgentSettings

    const view = normalizeAgentSettings(row)
    expect(view.enabled).toBe(false)
    expect(view.agentName).toBe(DEFAULT_AGENT_SETTINGS.agentName)
    expect(view.greeting).toBe(DEFAULT_AGENT_SETTINGS.greeting)
    expect(view.tone).toBe(DEFAULT_AGENT_SETTINGS.tone)
    expect(view.instructions).toBe('Talk about the shop.')
  })
})
