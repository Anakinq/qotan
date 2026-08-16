/**
 * Connector layer public API (Phase 5 — Qotan Connect).
 */

import { csvConnector } from './adapters/csv'
import { registerConnector } from './registry'

// Register the reference connector at import time so the generic pipeline can
// find it through the registry, exactly like future provider adapters will.
registerConnector(csvConnector)

export { csvConnector, parseCsv } from './adapters/csv'
export {
  CONNECTOR_AUDIT_EVENTS,
  logConnectorEvent,
} from './audit'
export type { ConnectorAuditEvent, ConnectorAuditInput } from './audit'
export {
  assertConnectorConnectionAvailable,
  createConnectorConnection,
  deleteConnectorConnection,
  getConnectorConnection,
  getConnectorConnectionById,
  listConnectorConnections,
  mapConnectorConnectionRow,
  setConnectorConnectionStatus,
  updateConnectorConnection,
} from './connection'
export type { CreateConnectorConnectionInput, UpdateConnectorConnectionInput } from './connection'
export {
  CONNECTOR_ENTITY_TYPES,
  CONNECTOR_RECORD_STATUSES,
  CONNECTOR_SYNC_STATUSES,
  CONNECTOR_TYPES,
  DEFAULT_CONNECTOR_LOW_STOCK_THRESHOLD,
  MAX_CONNECTOR_ORDER_ITEMS,
  MAX_CONNECTOR_PAYLOAD_SIZE,
  MAX_CONNECTOR_PRODUCT_IMAGES,
  MAX_CONNECTOR_RECORDS_PER_JOB,
} from './constants'
export {
  bindConnectorSecret,
  connectorSecretName,
  getConnectorCredentials,
  setConnectorConnectionCredentials,
  writeConnectorSecret,
} from './credentials'
export {
  ConnectorConnectionError,
  ConnectorDisabledError,
  ConnectorInputError,
  ConnectorNotSupportedError,
  ConnectorSecretError,
  ConnectorSyncError,
} from './errors'
export { runConnectorSync, mapJobRow, mapRecordRow } from './pipeline'
export type { ConnectorSyncResult, RunConnectorSyncInput } from './pipeline'
export { clearConnectorRegistry, getConnector, isRegisteredConnector, listRegisteredConnectors, registerConnector } from './registry'
export { classifyRecord, isNormalizedRecord } from './review'
export type { Classification } from './review'
export type {
  ConnectorAdapter,
  ConnectorAuthKind,
  ConnectorConnectionLike,
  ConnectorConnectionStatus,
  ConnectorCredentials,
  ConnectorDb,
  ConnectorDefinition,
  ConnectorEntityType,
  ConnectorRecordStatus,
  ConnectorSourceInput,
  ConnectorSyncDirection,
  ConnectorSyncJobSummary,
  ConnectorSyncRecord,
  ConnectorSyncRecordSummary,
  ConnectorSyncStatus,
  ConnectorType,
  NormalizedCustomerRecord,
  NormalizedInventoryRecord,
  NormalizedOrderRecord,
  NormalizedProductRecord,
  NormalizedRecord,
  ValidationIssue,
} from './types'
