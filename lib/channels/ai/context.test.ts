import { describe, expect, it } from 'vitest'

import { buildChannelPromptContext } from '@/lib/channels/ai/context'

describe('buildChannelPromptContext', () => {
  it('names the channel with a friendly label', () => {
    const context = buildChannelPromptContext({ channel: 'whatsapp', customerId: null })
    expect(context).toContain('WhatsApp')
    expect(context).not.toContain('whatsapp"')
  })

  it('includes the manager-supplied connection display name when present', () => {
    const context = buildChannelPromptContext({ channel: 'telegram', connectionDisplayName: 'Zuma Orders', customerId: null })
    expect(context).toContain('Zuma Orders')
  })

  it('omits the display name when absent', () => {
    const context = buildChannelPromptContext({ channel: 'web', customerId: null })
    expect(context).not.toMatch(/\(/)
  })

  it('notes a verified identity when a customer is bound', () => {
    const context = buildChannelPromptContext({ channel: 'instagram', customerId: 'c-1' })
    expect(context).toContain('verified identity')
    expect(context).not.toContain('not yet verified')
  })

  it('warns about unverified identities and never reveals them as identifiers', () => {
    const context = buildChannelPromptContext({ channel: 'email', customerId: null })
    expect(context).toContain('not yet verified')
    expect(context).toContain('do not discuss or disclose')
    expect(context).not.toContain('c-1')
    expect(context).not.toContain('email"')
  })

  it('never emits ids or identifiers of any kind', () => {
    const context = buildChannelPromptContext({ channel: 'whatsapp', connectionDisplayName: 'Zuma WhatsApp', customerId: 'c-1' })
    expect(context).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
    expect(context).not.toContain('c-1')
    expect(context).not.toContain('b-1')
  })

  it('truncates absurdly long display names defensively', () => {
    const context = buildChannelPromptContext({ channel: 'x', connectionDisplayName: 'a'.repeat(500), customerId: null })
    expect(context.length).toBeLessThan(500)
  })
})
