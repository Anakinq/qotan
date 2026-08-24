import { describe, expect, it } from 'vitest'

import { buildUiContextBlock, isContextualQuestion, QOTAN_SECTION_CONTEXT, normalizeSection } from '@/lib/qotan/ui-context'

describe('ui-context helpers', () => {
  it('detects contextual questions', () => {
    expect(isContextualQuestion('How do I use this?')).toBe(true)
    expect(isContextualQuestion('What is this?')).toBe(true)
    expect(isContextualQuestion('What can I do here?')).toBe(true)
    expect(isContextualQuestion('Show me')).toBe(true)
    expect(isContextualQuestion('What are my opening hours?')).toBe(false)
    expect(isContextualQuestion('How much is product X?')).toBe(false)
  })

  it('builds block for known section', () => {
    const block = buildUiContextBlock({ section: 'automations' })
    expect(block).toContain('Automations')
    expect(block).toContain('Create rules')
    expect(block).toContain('CURRENT QOTAN UI CONTEXT')
  })

  it('includes entity when provided', () => {
    const block = buildUiContextBlock({ section: 'customers', entityType: 'customer', entityId: '123' })
    expect(block).toContain('customer 123')
  })

  it('returns null for unknown', () => {
    expect(buildUiContextBlock({ section: 'unknown' })).toBeNull()
    expect(buildUiContextBlock(null)).toBeNull()
  })

  it('has canonical section context for all real sections', () => {
    const sections = ['home','customers','conversations','orders','products','knowledge','automations','analytics','marketing','connectors','settings','integrations','diagnostics'] as const
    for (const s of sections) {
      const meta = QOTAN_SECTION_CONTEXT[s]
      expect(meta, s).toBeDefined()
      expect(meta.capabilities.length).toBeGreaterThan(0)
    }
  })

  it('normalizes section labels', () => {
    expect(normalizeSection('Home')).toBe('home')
    expect(normalizeSection('automations')).toBe('automations')
    expect(normalizeSection('unknown-section')).toBe('unknown')
  })
})
