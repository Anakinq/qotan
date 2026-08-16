/**
 * Connector registry — the single place the generic pipeline asks for an
 * adapter. The pipeline never references a concrete connector.
 *
 * The core framework stays provider-independent: providers register themselves
 * here. Only the reference CSV connector is registered in production; future
 * adapters (Shopify, WooCommerce, Website, Excel, ...) plug in the same way
 * without touching the pipeline, database or UI.
 */

import type { ConnectorAdapter, ConnectorType } from './types'

const registry = new Map<ConnectorType, ConnectorAdapter>()

export function registerConnector(adapter: ConnectorAdapter): void {
  registry.set(adapter.connectorType, adapter)
}

export function getConnector(connectorType: ConnectorType): ConnectorAdapter {
  const adapter = registry.get(connectorType)
  if (!adapter) {
    throw new Error(`No connector adapter registered for "${connectorType}".`)
  }
  return adapter
}

export function isRegisteredConnector(connectorType: string): connectorType is ConnectorType {
  return registry.has(connectorType as ConnectorType)
}

export function listRegisteredConnectors(): ConnectorType[] {
  return [...registry.keys()]
}

/** Test helper only — never call this in production code paths. */
export function clearConnectorRegistry(): void {
  registry.clear()
}
