/**
 * Phase 5 — Qotan Connect: provider-independent connector contracts.
 *
 * The generic pipeline, the database and the UI consume ONLY these canonical
 * shapes. Provider adapters are responsible for converting a provider's raw
 * payload INTO normalized canonical records; provider-specific logic never
 * leaks past the adapter boundary. Future adapters (Shopify, WooCommerce,
 * Website, Excel, ...) plug into this exact contract without touching the
 * pipeline.
 */

export type ConnectorType = 'csv' | 'excel' | 'website' | 'shopify' | 'woocommerce'

export type ConnectorAuthKind = 'none' | 'api_key' | 'oauth' | 'basic'

/**
 * Lifecycle status of a connector connection (Phase 5 requirement 3).
 * Transitions are enforced in lib/connectors/connection.ts and never exposed
 * as free-form manager edits:
 *
 *   configuring <-> connected <-> disconnected, with 'error' the fail-closed
 *   outcome of a failed run and 'disabled' a manager-controlled state. The
 *   `enabled` boolean is a separate axis (like channels): a connected
 *   connection can be switched off without disconnecting.
 */
export type ConnectorConnectionStatus = 'configuring' | 'connected' | 'disconnected' | 'error' | 'disabled'

export type ConnectorSyncDirection = 'source_to_qotan' | 'qotan_to_source' | 'bidirectional'

export type ConnectorSyncStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled'

export type ConnectorRecordStatus = 'accepted' | 'rejected' | 'review' | 'skipped'

export type ConnectorEntityType = 'product' | 'customer' | 'order' | 'inventory'

/** A single validation problem on a normalized record. */
export interface ValidationIssue {
  field: string
  message: string
}

/** The raw source handed to a connector adapter (in-band for the reference connector). */
export interface ConnectorSourceInput {
  text: string
  format: 'csv' | 'json'
}

/**
 * Provider-independent credential envelope. Stored as ONE encrypted Vault
 * secret per connection; which fields apply depends on the connector's
 * auth_kind. Never returned to clients, never logged, never placed in AI
 * prompts.
 */
export interface ConnectorCredentials {
  apiKey?: string
  accessToken?: string
  refreshToken?: string
  webhookSecret?: string
  username?: string
  password?: string
}

/** Safe view of a connector catalog entry (no secrets, no provider internals). */
export interface ConnectorDefinition {
  providerType: string
  displayName: string
  description: string | null
  authKind: ConnectorAuthKind
  supportedEntities: ConnectorEntityType[]
  isActive: boolean
}

/**
 * The provider-independent adapter contract (Phase 5 requirement 1). A
 * connector turns a source payload into normalized canonical records; the
 * generic pipeline owns validation, classification, preview and persistence.
 */
export interface ConnectorAdapter {
  readonly connectorType: ConnectorType
  readonly authKind: ConnectorAuthKind
  parseAndNormalize(source: ConnectorSourceInput): Promise<NormalizedRecord[]>
}

// -----------------------------------------------------------------------------
// Normalized canonical records — the pipeline input and the ONLY data shape
// adapters may produce. Every field is canonical and sanitized.
// -----------------------------------------------------------------------------

export interface NormalizedProductVariantRecord {
  /** Optional provider-private identifier for stable repeat-import matching. */
  externalRef?: string
  sku?: string | null
  name?: string | null
  price?: number | null
  cost?: number | null
  options?: Record<string, string>
}

export interface NormalizedProductMediaRecord {
  url: string
  mediaType?: 'image' | 'video' | 'other'
  altText?: string | null
  position?: number
  isPrimary?: boolean
}

export interface NormalizedProductRecord {
  entityType: 'product'
  externalRef: string
  name: string
  description?: string | null
  sku?: string | null
  price: number
  currency?: string
  category?: string | null
  images?: string[]
  /** Selling-side cost input; NULL/absent = unknown. Never fabricated. */
  cost?: number | null
  /** Arbitrary key/value attributes, e.g. material, origin, warranty. */
  attributes?: Record<string, string>
  variants?: NormalizedProductVariantRecord[]
  media?: NormalizedProductMediaRecord[]
}

export interface NormalizedCustomerRecord {
  entityType: 'customer'
  externalRef: string
  name: string
  phone?: string | null
  email?: string | null
  address?: string | null
  notes?: string | null
}

export interface NormalizedInventoryRecord {
  entityType: 'inventory'
  externalRef: string
  /** External ref of the product this stock belongs to (resolved server-side). */
  productExternalRef: string
  quantity: number
  lowStockThreshold?: number
}

export interface NormalizedOrderRecord {
  entityType: 'order'
  externalRef: string
  /** External ref of the customer (resolved server-side; null = walk-in). */
  customerExternalRef?: string | null
  items: { productExternalRef: string; quantity: number }[]
  discount?: number
  notes?: string | null
  currency?: string
}

export type NormalizedRecord =
  | NormalizedProductRecord
  | NormalizedCustomerRecord
  | NormalizedInventoryRecord
  | NormalizedOrderRecord

// -----------------------------------------------------------------------------
// Safe server-side views / DTOs. Credentials, external refs and provider
// internals NEVER appear in these.
// -----------------------------------------------------------------------------

/** Server-side view of a connector connection (never client-supplied secrets). */
export interface ConnectorConnectionLike {
  id: string
  businessId: string
  connectorType: ConnectorType
  displayName: string
  status: ConnectorConnectionStatus
  enabled: boolean
  configMetadata: Record<string, unknown>
  authSecretId: string | null
  lastSyncAt: string | null
  lastSyncStatus: ConnectorSyncStatus | null
  lastError: string | null
  lastErrorAt: string | null
  createdAt: string | null
  updatedAt: string | null
}

/** Safe sync-job summary (counts + structured error, never secrets). */
export interface ConnectorSyncJobSummary {
  id: string
  connectionId: string
  connectorType: ConnectorType
  direction: ConnectorSyncDirection
  status: ConnectorSyncStatus
  preview: boolean
  recordsDiscovered: number
  recordsAccepted: number
  recordsUpdated: number
  recordsRejected: number
  recordsReview: number
  error: { code?: string; message: string } | null
  startedAt: string | null
  completedAt: string | null
  createdAt: string
}

/** Safe per-record outcome DTO (no external_ref, no raw payload). */
export interface ConnectorSyncRecordSummary {
  id: string
  entityType: ConnectorEntityType
  status: ConnectorRecordStatus
  action: 'create' | 'update' | 'skip' | 'reject' | 'review'
  validationErrors: ValidationIssue[]
  conflicts: string[]
  canonicalTargetId: string | null
  createdAt: string
}

/** Internal per-record outcome stored by the pipeline (payload is sanitized). */
export interface ConnectorSyncRecord {
  entityType: ConnectorEntityType
  externalRef: string
  status: ConnectorRecordStatus
  action: 'create' | 'update' | 'skip' | 'reject' | 'review'
  validationErrors: ValidationIssue[]
  conflicts: { field: string; message: string }[]
  canonicalTargetId: string | null
  /** Sanitized canonical snapshot — never raw provider payloads or credentials. */
  payload: Record<string, unknown>
}

/** Minimal Supabase surface the connector layer consumes (both real client and test fake). */
export interface ConnectorDb {
  from(table: string): any
  rpc(
    name: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>
}
