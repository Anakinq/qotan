/**
 * Connector ingestion pipeline (Phase 5).
 *
 * The provider-independent engine every connector runs through. It:
 *   1. Guards the connection (exists / belongs / enabled / connected).
 *   2. Asks the registry for the adapter for the connection's type.
 *   3. Parses + normalizes the source (adapter) into canonical records.
 *   4. Claims a sync job (pending -> running, CAS) mirroring the channel
 *      queues, so a future scheduled sweep can adopt it unchanged.
 *   5. Classifies every record (accepted / rejected / review).
 *   6. PREVIEW: returns outcomes without touching canonical data — genuinely
 *      non-mutating, nothing is persisted.
 *   7. IMPORT: resolves canonical targets ONLY from this job's accepted
 *      records or prior connector_sync_records (never client-supplied ids),
 *      calls the service-role canonical RPCs, records per-record outcomes and
 *      finalizes the job.
 *
 * external_ref is server-side ONLY: it is never placed in any DTO, audit
 * event or log. Record payloads stored in connector_sync_records are
 * sanitized canonical snapshots — never raw provider payloads or credentials.
 */

import { logger } from '@/lib/logger'

import { CONNECTOR_AUDIT_EVENTS, logConnectorEvent } from './audit'
import { DEFAULT_CONNECTOR_LOW_STOCK_THRESHOLD, MAX_CONNECTOR_RECORDS_PER_JOB } from './constants'
import { assertConnectorConnectionAvailable } from './connection'
import { ConnectorInputError, ConnectorNotSupportedError, ConnectorSyncError } from './errors'
import { dispatchAutomationEvent } from '@/lib/automation/dispatch-hook'
import { getConnector } from './registry'
import { classifyRecord, isNormalizedRecord } from './review'
import type {
  ConnectorDb,
  ConnectorEntityType,
  ConnectorSourceInput,
  ConnectorSyncDirection,
  ConnectorSyncJobSummary,
  ConnectorSyncRecord,
  ConnectorSyncRecordSummary,
  NormalizedRecord,
  NormalizedProductRecord,
} from './types'

export interface RunConnectorSyncInput {
  /** Service-role client — canonical RPCs and record writes require it. */
  admin: ConnectorDb
  businessId: string
  connectionId: string
  source: ConnectorSourceInput
  direction: ConnectorSyncDirection
  preview: boolean
  actor?: string | null
}

export interface ConnectorSyncResult {
  job: ConnectorSyncJobSummary
  /** Per-record outcomes; in preview these are in-memory, never persisted. */
  records: ConnectorSyncRecordSummary[]
}

type JobRow = Record<string, unknown>
type RecordRow = Record<string, unknown>

const RECORD_ENTITY_ORDER: readonly ConnectorEntityType[] = ['product', 'customer', 'inventory', 'order']

export function mapJobRow(row: JobRow): ConnectorSyncJobSummary {  const errorValue = (row.error as Record<string, unknown> | null) ?? null
  return {
    id: row.id as string,
    connectionId: row.connection_id as string,
    connectorType: row.connector_type as ConnectorSyncJobSummary['connectorType'],
    direction: row.direction as ConnectorSyncDirection,
    status: row.status as ConnectorSyncJobSummary['status'],
    preview: Boolean(row.preview),
    recordsDiscovered: Number(row.records_discovered ?? 0),
    recordsAccepted: Number(row.records_accepted ?? 0),
    recordsUpdated: Number(row.records_updated ?? 0),
    recordsRejected: Number(row.records_rejected ?? 0),
    recordsReview: Number(row.records_review ?? 0),
    error: errorValue
      ? { code: typeof errorValue.code === 'string' ? errorValue.code : undefined, message: String(errorValue.message ?? '') }
      : null,
    startedAt: (row.started_at as string | null) ?? null,
    completedAt: (row.completed_at as string | null) ?? null,
    createdAt: (row.created_at as string | null) ?? new Date().toISOString(),
  }
}

export function mapRecordRow(row: RecordRow): ConnectorSyncRecordSummary {
  const rawErrors = Array.isArray(row.validation_errors)
    ? (row.validation_errors as unknown[])
    : []
  const rawConflicts = Array.isArray(row.conflicts) ? (row.conflicts as unknown[]) : []
  return {
    id: row.id as string,
    entityType: row.entity_type as ConnectorSyncRecordSummary['entityType'],
    status: row.status as ConnectorSyncRecordSummary['status'],
    action: row.action as ConnectorSyncRecordSummary['action'],
    validationErrors: rawErrors
      .map((e) => (typeof e === 'object' && e !== null ? (e as { field?: unknown; message?: unknown }) : {}))
      .map((e) => ({ field: String(e.field ?? ''), message: String(e.message ?? '') })),
    conflicts: rawConflicts
      .map((c) => (typeof c === 'object' && c !== null ? (c as { message?: unknown }) : {}))
      .map((c) => String(c.message ?? '')),
    canonicalTargetId: (row.canonical_target_id as string | null) ?? null,
    createdAt: (row.created_at as string | null) ?? new Date().toISOString(),
  }
}

/**
 * Resolves external refs -> canonical ids from THIS job's accepted records
 * first, then from prior connector_sync_records. Canonical targets are never
 * client-supplied.
 */
class TargetResolver {
  private readonly map = new Map<string, string>()

  constructor(
    private readonly admin: ConnectorDb,
    private readonly businessId: string,
    private readonly connectionId: string,
  ) {}

  private key(entityType: ConnectorEntityType, externalRef: string): string {
    return `${entityType}:${externalRef}`
  }

  remember(entityType: ConnectorEntityType, externalRef: string, canonicalId: string): void {
    this.map.set(this.key(entityType, externalRef), canonicalId)
  }

  async resolve(entityType: ConnectorEntityType, externalRef: string): Promise<string | null> {
    const key = this.key(entityType, externalRef)
    const known = this.map.get(key)
    if (known) return known

    const { data, error } = await this.admin
      .from('connector_sync_records')
      .select('canonical_target_id')
      .eq('business_id', this.businessId)
      .eq('connection_id', this.connectionId)
      .eq('entity_type', entityType)
      .eq('external_ref', externalRef)
      .eq('status', 'accepted')
      .order('created_at', { ascending: false })
      .limit(1)

    if (error) {
      logger.error('Connector target resolution failed', {
        businessId: this.businessId,
        connectionId: this.connectionId,
        entityType,
        error: error.message,
      })
      throw error
    }

    const rows = (data as { canonical_target_id: string | null }[] | null) ?? []
    const canonicalId = rows[0]?.canonical_target_id ?? null
    if (canonicalId) {
      this.map.set(key, canonicalId)
    }
    return canonicalId
  }
}

function sanitizedPayload(record: NormalizedRecord): Record<string, unknown> {
  switch (record.entityType) {
    case 'product': {
      const p = record as Extract<NormalizedRecord, { entityType: 'product' }>
      return {
        name: p.name,
        ...(p.description ? { description: p.description } : {}),
        ...(p.sku ? { sku: p.sku } : {}),
        price: p.price,
        ...(p.currency ? { currency: p.currency } : {}),
        ...(p.category ? { category: p.category } : {}),
        ...(p.images?.length ? { images: p.images } : {}),
        ...(p.cost !== undefined && p.cost !== null ? { cost: p.cost } : {}),
        ...(p.attributes !== undefined ? { attributes: p.attributes } : {}),
        ...(p.variants?.length ? { variants: p.variants } : {}),
        ...(p.media?.length ? { media: p.media } : {}),
      }
    }
    case 'customer': {
      const c = record as Extract<NormalizedRecord, { entityType: 'customer' }>
      return {
        name: c.name,
        ...(c.phone ? { phone: c.phone } : {}),
        ...(c.email ? { email: c.email } : {}),
        ...(c.address ? { address: c.address } : {}),
        ...(c.notes ? { notes: c.notes } : {}),
      }
    }
    case 'inventory': {
      const i = record as Extract<NormalizedRecord, { entityType: 'inventory' }>
      return {
        quantity: i.quantity,
        ...(i.lowStockThreshold !== undefined && i.lowStockThreshold !== null
          ? { lowStockThreshold: i.lowStockThreshold }
          : {}),
      }
    }
    case 'order': {
      const o = record as Extract<NormalizedRecord, { entityType: 'order' }>
      return {
        ...(o.discount !== undefined && o.discount !== null ? { discount: o.discount } : {}),
        ...(o.notes ? { notes: o.notes } : {}),
        ...(o.currency ? { currency: o.currency } : {}),
        items: o.items.map((item) => ({ quantity: item.quantity })),
      }
    }
    default:
      return {}
  }
}

function productPayload(record: NormalizedProductRecord): Record<string, unknown> {
  return {
    name: record.name,
    ...(record.description ? { description: record.description } : {}),
    ...(record.sku ? { sku: record.sku } : {}),
    price: record.price,
    currency: record.currency ?? 'NGN',
    ...(record.category ? { category: record.category } : {}),
    ...(record.images?.length ? { images: record.images } : {}),
    ...(record.cost !== undefined && record.cost !== null ? { cost: record.cost } : {}),
    ...(record.attributes !== undefined ? { attributes: record.attributes } : {}),
    ...(record.variants?.length
      ? {
          variants: record.variants.map((variant) => ({
            ...(variant.sku ? { sku: variant.sku } : {}),
            ...(variant.name ? { name: variant.name } : {}),
            ...(variant.price !== undefined && variant.price !== null ? { price: variant.price } : {}),
            ...(variant.cost !== undefined && variant.cost !== null ? { cost: variant.cost } : {}),
            ...(variant.options !== undefined ? { options: variant.options } : {}),
          })),
        }
      : {}),
    ...(record.media?.length
      ? {
          media: record.media.map((media) => ({
            url: media.url,
            ...(media.mediaType ? { media_type: media.mediaType } : {}),
            ...(media.altText ? { alt_text: media.altText } : {}),
            ...(media.position !== undefined && media.position !== null ? { position: media.position } : {}),
            ...(media.isPrimary !== undefined ? { is_primary: media.isPrimary } : {}),
          })),
        }
      : {}),
  }
}

async function claimJob(admin: ConnectorDb, businessId: string, jobId: string): Promise<boolean> {
  const now = new Date().toISOString()
  const { data, error } = await admin
    .from('connector_sync_jobs')
    .update({ status: 'running', claimed_at: now, started_at: now, attempt_count: 1 })
    .eq('business_id', businessId)
    .eq('id', jobId)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle()

  if (error) {
    logger.error('Connector job claim failed', { businessId, jobId, error: error.message })
    throw error
  }
  return Boolean(data)
}

async function finalizeJob(
  admin: ConnectorDb,
  businessId: string,
  jobId: string,
  counts: { discovered: number; accepted: number; updated: number; rejected: number; review: number },
  errorValue: { code: string; message: string } | null,
): Promise<void> {
  const patch: Record<string, unknown> = {
    status: errorValue ? 'failed' : 'completed',
    completed_at: new Date().toISOString(),
    records_discovered: counts.discovered,
    records_accepted: counts.accepted,
    records_updated: counts.updated,
    records_rejected: counts.rejected,
    records_review: counts.review,
    error: errorValue,
  }

  const { error } = await admin
    .from('connector_sync_jobs')
    .update(patch)
    .eq('business_id', businessId)
    .eq('id', jobId)

  if (error) {
    logger.error('Connector job finalize failed', { businessId, jobId, error: error.message })
    throw error
  }
}

async function stampConnectionSync(
  admin: ConnectorDb,
  connectionId: string,
  status: 'completed' | 'failed',
  lastError: string | null,
): Promise<void> {
  const patch: Record<string, unknown> = {
    last_sync_at: new Date().toISOString(),
    last_sync_status: status,
  }
  if (status === 'completed') {
    patch.last_error = null
    patch.last_error_at = null
  } else {
    patch.last_error = lastError
    patch.last_error_at = new Date().toISOString()
  }

  const { error } = await admin.from('connector_connections').update(patch).eq('id', connectionId)
  if (error) {
    logger.error('Connector connection sync stamp failed', { connectionId, error: error.message })
    throw error
  }
}

function summaryFromRecord(record: NormalizedRecord, classification: ReturnType<typeof classifyRecord>): ConnectorSyncRecordSummary {
  return {
    id: '',
    entityType: record.entityType,
    status: classification.status,
    action:
      classification.status === 'accepted'
        ? 'create'
        : classification.status === 'rejected'
          ? 'reject'
          : 'review',
    validationErrors: classification.validationErrors,
    conflicts: [],
    canonicalTargetId: null,
    createdAt: new Date().toISOString(),
  }
}

export async function runConnectorSync(input: RunConnectorSyncInput): Promise<ConnectorSyncResult> {
  const { admin, businessId, connectionId, source, direction, preview, actor } = input

  if (direction !== 'source_to_qotan') {
    throw new ConnectorNotSupportedError(`Connector direction "${direction}" is not yet supported.`)
  }

  if (!source || typeof source.text !== 'string' || source.text.length === 0) {
    throw new ConnectorInputError('Connector source payload is required.')
  }

  const connection = await assertConnectorConnectionAvailable(admin, businessId, connectionId)

  let adapter
  try {
    adapter = getConnector(connection.connectorType)
  } catch {
    throw new ConnectorNotSupportedError(`Connector "${connection.connectorType}" is not implemented yet.`)
  }

  // 1. Parse + normalize through the adapter (untrusted input).
  let normalized: NormalizedRecord[]
  try {
    normalized = await adapter.parseAndNormalize(source)
  } catch (error) {
    throw new ConnectorInputError(
      `Could not parse the connector payload: ${error instanceof Error ? error.message : 'invalid payload'}.`,
    )
  }

  if (!Array.isArray(normalized) || normalized.length === 0) {
    throw new ConnectorInputError('The connector payload contains no records.')
  }
  if (normalized.length > MAX_CONNECTOR_RECORDS_PER_JOB) {
    throw new ConnectorInputError(
      `The connector payload exceeds the ${MAX_CONNECTOR_RECORDS_PER_JOB} record limit.`,
    )
  }
  for (const record of normalized) {
    if (!isNormalizedRecord(record)) {
      throw new ConnectorInputError('The connector produced a malformed record.')
    }
  }

  // 2. Create + claim the job (CAS pending -> running).
  const { data: jobRow, error: createError } = await admin
    .from('connector_sync_jobs')
    .insert({
      business_id: businessId,
      connection_id: connectionId,
      connector_type: connection.connectorType,
      direction,
      status: 'pending',
      preview,
      metadata: { source_format: source.format },
    })
    .select('*')
    .maybeSingle()

  if (createError) {
    logger.error('Connector job create failed', { businessId, connectionId, error: createError.message })
    throw createError
  }
  const jobId = (jobRow as JobRow).id as string

  const claimed = await claimJob(admin, businessId, jobId)
  if (!claimed) {
    throw new ConnectorSyncError('Another sync is already running for this connection.')
  }

  await logConnectorEvent(admin, {
    businessId,
    connectorType: connection.connectorType,
    action: preview ? CONNECTOR_AUDIT_EVENTS.syncPreviewed : CONNECTOR_AUDIT_EVENTS.syncStarted,
    actor,
    metadata: { jobId, connectionId },
  })

  // 3. Classify every record.
  const classified = normalized.map((record) => ({
    record,
    classification: classifyRecord(record),
  }))

  const counts = {
    discovered: normalized.length,
    accepted: classified.filter((c) => c.classification.status === 'accepted').length,
    updated: 0,
    rejected: classified.filter((c) => c.classification.status === 'rejected').length,
    review: classified.filter((c) => c.classification.status === 'review').length,
  }

  // 4. PREVIEW: genuinely non-mutating — nothing is persisted.
  if (preview) {
    await finalizeJob(admin, businessId, jobId, counts, null)
    await logConnectorEvent(admin, {
      businessId,
      connectorType: connection.connectorType,
      action: CONNECTOR_AUDIT_EVENTS.syncCompleted,
      actor,
      metadata: { jobId, preview: true, ...counts },
    })

    const { data: previewRow, error: previewReloadError } = await admin
      .from('connector_sync_jobs')
      .select('*')
      .eq('business_id', businessId)
      .eq('id', jobId)
      .maybeSingle()

    if (previewReloadError) {
      logger.error('Connector preview job reload failed', { businessId, jobId, error: previewReloadError.message })
    }

    const job = mapJobRow((previewRow as JobRow) ?? ({ ...(jobRow as JobRow), ...counts } as unknown as JobRow))
    return {
      job,
      records: classified.map(({ record, classification }) => summaryFromRecord(record, classification)),
    }
  }

  // 5. IMPORT: resolve + write canonical records.
  const resolver = new TargetResolver(admin, businessId, connectionId)
  const outcomes: ConnectorSyncRecord[] = []
  const rejectedCodes = new Set<string>()
  let acceptedCount = 0
  let updatedCount = 0

  try {
    const accepted = classified.filter((c) => c.classification.status === 'accepted')

    // Deterministic order so products/customers exist before inventory/orders.
    const byEntity = new Map<ConnectorEntityType, typeof accepted>()
    for (const entityType of RECORD_ENTITY_ORDER) {
      byEntity.set(entityType, accepted.filter((c) => c.record.entityType === entityType))
    }

    for (const entityType of RECORD_ENTITY_ORDER) {
      for (const { record } of byEntity.get(entityType) ?? []) {
        const outcome = await applyCanonical(admin, businessId, connectionId, record, resolver)
        if (outcome.status === 'accepted') {
          acceptedCount += 1
          if (outcome.action === 'update') updatedCount += 1
        } else if (outcome.status === 'rejected') {
          for (const issue of outcome.validationErrors) {
            rejectedCodes.add(issue.message)
          }
        }
        outcomes.push(outcome)
      }
    }

    // Rejected / review / skipped records from classification (no canonical write).
    for (const { record, classification } of classified) {
      if (classification.status === 'accepted') continue
      outcomes.push({
        entityType: record.entityType,
        externalRef: record.externalRef,
        status: classification.status,
        action: classification.status === 'rejected' ? 'reject' : 'review',
        validationErrors: classification.validationErrors,
        conflicts: [],
        canonicalTargetId: null,
        payload: sanitizedPayload(record),
      })
    }

    // Persist record outcomes in batches.
    await persistRecords(admin, businessId, connectionId, jobId, outcomes)

    counts.accepted = acceptedCount
    counts.updated = updatedCount
    counts.rejected = outcomes.filter((o) => o.status === 'rejected').length
    counts.review = outcomes.filter((o) => o.status === 'review').length

    await finalizeJob(admin, businessId, jobId, counts, null)
    await stampConnectionSync(admin, connectionId, 'completed', null)

    await logConnectorEvent(admin, {
      businessId,
      connectorType: connection.connectorType,
      action: CONNECTOR_AUDIT_EVENTS.syncCompleted,
      actor,
      metadata: { jobId, ...counts },
    })
    if (counts.review > 0) {
      await logConnectorEvent(admin, {
        businessId,
        connectorType: connection.connectorType,
        action: CONNECTOR_AUDIT_EVENTS.syncRecordsReview,
        actor,
        metadata: { jobId, recordsReview: counts.review },
      })
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Connector sync failed.'
    const code = rejectedCodes.size > 0 ? [...rejectedCodes].join(',') : 'CONNECTOR_SYNC_FAILED'

    try {
      await finalizeJob(admin, businessId, jobId, counts, { code, message })
      await stampConnectionSync(admin, connectionId, 'failed', message)
    } catch (finalizeError) {
      logger.error('Connector job failure finalize failed', { businessId, jobId, error: finalizeError })
    }

    await logConnectorEvent(admin, {
      businessId,
      connectorType: connection.connectorType,
      action: CONNECTOR_AUDIT_EVENTS.syncFailed,
      actor,
      metadata: { jobId, code },
    })

    if (error instanceof ConnectorSyncError || error instanceof ConnectorInputError) {
      throw error
    }
    throw new ConnectorSyncError(message, { code })
  }

  // Reload the finalized job for the summary.
  const { data: finalRow, error: reloadError } = await admin
    .from('connector_sync_jobs')
    .select('*')
    .eq('business_id', businessId)
    .eq('id', jobId)
    .maybeSingle()

  if (reloadError) {
    logger.error('Connector job reload failed', { businessId, jobId, error: reloadError.message })
  }

  const job = mapJobRow((finalRow as JobRow) ?? ({ id: jobId } as JobRow))

  return {
    job,
    records: outcomes.map((outcome) => ({
      id: '',
      entityType: outcome.entityType,
      status: outcome.status,
      action: outcome.action,
      validationErrors: outcome.validationErrors,
      conflicts: outcome.conflicts.map((c) => c.message),
      canonicalTargetId: outcome.canonicalTargetId,
      createdAt: new Date().toISOString(),
    })),
  }
}

async function applyCanonical(
  admin: ConnectorDb,
  businessId: string,
  connectionId: string,
  record: NormalizedRecord,
  resolver: TargetResolver,
): Promise<ConnectorSyncRecord> {
  switch (record.entityType) {
    case 'product':
      return applyProduct(admin, businessId, connectionId, record, resolver)
    case 'customer':
      return applyCustomer(admin, businessId, connectionId, record, resolver)
    case 'inventory':
      return applyInventory(admin, businessId, connectionId, record, resolver)
    case 'order':
      return applyOrder(admin, businessId, connectionId, record, resolver)
  }
}

function rpcErrorResult(
  record: NormalizedRecord,
  result: { error?: string; code?: string },
): ConnectorSyncRecord {
  return {
    entityType: record.entityType,
    externalRef: record.externalRef,
    status: 'rejected',
    action: 'reject',
    validationErrors: [{ field: 'canonical', message: result.code ?? result.error ?? 'Import failed.' }],
    conflicts: [],
    canonicalTargetId: null,
    payload: sanitizedPayload(record),
  }
}

async function applyProduct(
  admin: ConnectorDb,
  businessId: string,
  connectionId: string,
  record: Extract<NormalizedRecord, { entityType: 'product' }>,
  resolver: TargetResolver,
): Promise<ConnectorSyncRecord> {
  const { data, error } = await admin.rpc('connector_upsert_product_v2', {
    p_business_id: businessId,
    p_connection_id: connectionId,
    p_external_ref: record.externalRef,
    p_payload: productPayload(record),
  })

  if (error) {
    logger.error('Connector product upsert failed', { businessId, connectionId, error: error.message })
    return rpcErrorResult(record, { code: 'RPC_ERROR' })
  }

  const result = data as { ok?: boolean; id?: string; created?: boolean; error?: string; code?: string }
  if (!result.ok || !result.id) {
    return rpcErrorResult(record, result)
  }

  resolver.remember('product', record.externalRef, result.id)
  return {
    entityType: 'product',
    externalRef: record.externalRef,
    status: 'accepted',
    action: result.created ? 'create' : 'update',
    validationErrors: [],
    conflicts: [],
    canonicalTargetId: result.id,
    payload: sanitizedPayload(record),
  }
}

async function applyCustomer(
  admin: ConnectorDb,
  businessId: string,
  connectionId: string,
  record: Extract<NormalizedRecord, { entityType: 'customer' }>,
  resolver: TargetResolver,
): Promise<ConnectorSyncRecord> {
  const { data, error } = await admin.rpc('connector_upsert_customer', {
    p_business_id: businessId,
    p_connection_id: connectionId,
    p_external_ref: record.externalRef,
    p_payload: {
      name: record.name,
      phone: record.phone ?? null,
      email: record.email ?? null,
      address: record.address ?? null,
      notes: record.notes ?? null,
    },
  })

  if (error) {
    logger.error('Connector customer upsert failed', { businessId, connectionId, error: error.message })
    return rpcErrorResult(record, { code: 'RPC_ERROR' })
  }

  const result = data as { ok?: boolean; id?: string; created?: boolean; error?: string; code?: string }
  if (!result.ok || !result.id) {
    return rpcErrorResult(record, result)
  }

  resolver.remember('customer', record.externalRef, result.id)

  // Automation dispatch: customer.created (only for new customers)
  if (result.created) {
    dispatchAutomationEvent({
      supabase: admin,
      businessId,
      triggerType: 'customer.created',
      entityId: result.id,
      entityType: 'customer',
      context: { name: record.name, phone: record.phone, email: record.email, source: 'connector' },
    })
  }

  return {
    entityType: 'customer',
    externalRef: record.externalRef,
    status: 'accepted',
    action: result.created ? 'create' : 'update',
    validationErrors: [],
    conflicts: [],
    canonicalTargetId: result.id,
    payload: sanitizedPayload(record),
  }
}

async function applyInventory(
  admin: ConnectorDb,
  businessId: string,
  connectionId: string,
  record: Extract<NormalizedRecord, { entityType: 'inventory' }>,
  resolver: TargetResolver,
): Promise<ConnectorSyncRecord> {
  const productId = await resolver.resolve('product', record.productExternalRef)
  if (!productId) {
    return {
      entityType: 'inventory',
      externalRef: record.externalRef,
      status: 'skipped',
      action: 'skip',
      validationErrors: [],
      conflicts: [{ field: 'productExternalRef', message: `Product "${record.productExternalRef}" is not known to this connection.` }],
      canonicalTargetId: null,
      payload: sanitizedPayload(record),
    }
  }

  const { data, error } = await admin.rpc('connector_upsert_inventory', {
    p_business_id: businessId,
    p_connection_id: connectionId,
    p_external_ref: record.externalRef,
    p_product_id: productId,
    p_quantity: record.quantity,
    p_low_stock_threshold:
      record.lowStockThreshold !== undefined && record.lowStockThreshold !== null
        ? record.lowStockThreshold
        : DEFAULT_CONNECTOR_LOW_STOCK_THRESHOLD,
  })

  if (error) {
    logger.error('Connector inventory upsert failed', { businessId, connectionId, error: error.message })
    return rpcErrorResult(record, { code: 'RPC_ERROR' })
  }

  const result = data as { ok?: boolean; id?: string; error?: string; code?: string }
  if (!result.ok || !result.id) {
    return rpcErrorResult(record, result)
  }

  return {
    entityType: 'inventory',
    externalRef: record.externalRef,
    status: 'accepted',
    action: 'update',
    validationErrors: [],
    conflicts: [],
    canonicalTargetId: result.id,
    payload: sanitizedPayload(record),
  }
}

async function applyOrder(
  admin: ConnectorDb,
  businessId: string,
  connectionId: string,
  record: Extract<NormalizedRecord, { entityType: 'order' }>,
  resolver: TargetResolver,
): Promise<ConnectorSyncRecord> {
  const conflicts: { field: string; message: string }[] = []

  const itemIds: { productId: string; quantity: number }[] = []
  for (const item of record.items) {
    const productId = await resolver.resolve('product', item.productExternalRef)
    if (!productId) {
      conflicts.push({
        field: 'items',
        message: `Product "${item.productExternalRef}" is not known to this connection.`,
      })
    } else {
      itemIds.push({ productId, quantity: item.quantity })
    }
  }

  if (conflicts.length > 0) {
    return {
      entityType: 'order',
      externalRef: record.externalRef,
      status: 'skipped',
      action: 'skip',
      validationErrors: [],
      conflicts,
      canonicalTargetId: null,
      payload: sanitizedPayload(record),
    }
  }

  let customerId: string | null = null
  if (record.customerExternalRef) {
    customerId = await resolver.resolve('customer', record.customerExternalRef)
    if (!customerId) {
      return {
        entityType: 'order',
        externalRef: record.externalRef,
        status: 'skipped',
        action: 'skip',
        validationErrors: [],
        conflicts: [
          {
            field: 'customerExternalRef',
            message: `Customer "${record.customerExternalRef}" is not known to this connection.`,
          },
        ],
        canonicalTargetId: null,
        payload: sanitizedPayload(record),
      }
    }
  }

  const { data, error } = await admin.rpc('connector_import_order', {
    p_business_id: businessId,
    p_connection_id: connectionId,
    p_external_ref: record.externalRef,
    p_payload: {
      customer_id: customerId,
      items: itemIds.map((item) => ({ product_id: item.productId, quantity: item.quantity })),
      discount: record.discount ?? 0,
      notes: record.notes ?? null,
      currency: record.currency ?? 'NGN',
    },
  })

  if (error) {
    logger.error('Connector order import failed', { businessId, connectionId, error: error.message })
    return rpcErrorResult(record, { code: 'RPC_ERROR' })
  }

  const result = data as { ok?: boolean; order_id?: string; error?: string; code?: string }
  if (!result.ok || !result.order_id) {
    return rpcErrorResult(record, result)
  }

  // Automation dispatch: order.created
  dispatchAutomationEvent({
    supabase: admin,
    businessId,
    triggerType: 'order.created',
    entityId: result.order_id,
    entityType: 'order',
    context: { currency: record.currency ?? 'NGN', source: 'connector' },
  })

  return {
    entityType: 'order',
    externalRef: record.externalRef,
    status: 'accepted',
    action: 'create',
    validationErrors: [],
    conflicts: [],
    canonicalTargetId: result.order_id,
    payload: sanitizedPayload(record),
  }
}

async function persistRecords(
  admin: ConnectorDb,
  businessId: string,
  connectionId: string,
  jobId: string,
  outcomes: ConnectorSyncRecord[],
): Promise<void> {
  const CHUNK_SIZE = 100
  for (let start = 0; start < outcomes.length; start += CHUNK_SIZE) {
    const chunk = outcomes.slice(start, start + CHUNK_SIZE)
    const rows = chunk.map((outcome) => ({
      business_id: businessId,
      sync_job_id: jobId,
      connection_id: connectionId,
      entity_type: outcome.entityType,
      external_ref: outcome.externalRef || null,
      action: outcome.action,
      status: outcome.status,
      validation_errors: outcome.validationErrors,
      conflicts: outcome.conflicts,
      canonical_target_id: outcome.canonicalTargetId,
      payload: outcome.payload,
    }))

    const { error } = await admin.from('connector_sync_records').insert(rows)
    if (error) {
      logger.error('Connector record persist failed', { businessId, jobId, error: error.message })
      throw error
    }
  }
}
