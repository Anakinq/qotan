import { describe, expect, it, beforeEach } from 'vitest'

import { csvConnector } from '@/lib/connectors/adapters/csv'
import {
  clearConnectorRegistry,
  getConnector,
  isRegisteredConnector,
  listRegisteredConnectors,
  registerConnector,
} from '@/lib/connectors/registry'

const fakeAdapter = {
  connectorType: 'csv' as const,
  authKind: 'none' as const,
  async parseAndNormalize() {
    return []
  },
}

describe('connector registry', () => {
  beforeEach(() => {
    clearConnectorRegistry()
  })

  it('starts empty', () => {
    expect(listRegisteredConnectors()).toEqual([])
    expect(isRegisteredConnector('csv')).toBe(false)
  })

  it('registers, lists and resolves a connector', () => {
    registerConnector(fakeAdapter)

    expect(listRegisteredConnectors()).toEqual(['csv'])
    expect(isRegisteredConnector('csv')).toBe(true)
    expect(isRegisteredConnector('shopify')).toBe(false)
    expect(getConnector('csv')).toBe(fakeAdapter)
  })

  it('throws for an unregistered connector', () => {
    expect(() => getConnector('csv')).toThrow(/No connector adapter registered/)
  })

  it('overwrites a registration for the same type (last one wins)', () => {
    registerConnector(fakeAdapter)
    const replacement = { ...fakeAdapter, parseAndNormalize: async () => [] }
    registerConnector(replacement)

    expect(getConnector('csv')).toBe(replacement)
  })

  it('clearConnectorRegistry empties the registry (test helper only)', () => {
    registerConnector(fakeAdapter)
    clearConnectorRegistry()

    expect(listRegisteredConnectors()).toEqual([])
    expect(() => getConnector('csv')).toThrow()
  })

  it('registers the reference CSV connector through the public index', async () => {
    const mod = await import('@/lib/connectors')
    expect(mod.isRegisteredConnector('csv')).toBe(true)
    expect(mod.getConnector('csv')).toBe(csvConnector)
  })
})
