import { describe, expect, it } from 'vitest'

import '@/lib/connectors'
import { csvConnector } from '@/lib/connectors/adapters/csv'
import { runConnectorSync, mapJobRow, mapRecordRow } from '@/lib/connectors/pipeline'
import { registerConnector, clearConnectorRegistry } from '@/lib/connectors/registry'
import { ConnectorInputError, ConnectorNotSupportedError, ConnectorSyncError, ConnectorConnectionError } from '@/lib/connectors/errors'
import type { ConnectorDb, ConnectorSourceInput } from '@/lib/connectors/types'
import {
  createFakeConnectorClient,
  seedConnection,
  type FakeConnectorStore,
} from '@/tests/helpers/fake-supabase-connectors'

const BUSINESS = 'b-1'

function sourceJson(rows: unknown[]): ConnectorSourceInput {
  return { text: JSON.stringify(rows), format: 'json' }
}

function connectedConnection(store: FakeConnectorStore, overrides: Record<string, unknown> = {}) {
  return seedConnection(store, {
    business_id: BUSINESS,
    connector_type: 'csv',
    id: 'conn-1',
    status: 'connected',
    enabled: true,
    ...overrides,
  })
}

const FULL_PAYLOAD = sourceJson([
  { entity: 'product', externalRef: 'EXT-P1', name: 'Jollof Rice', sku: 'JLR-001', price: 3500, currency: 'NGN', category: 'Food' },
  { entity: 'customer', externalRef: 'C-1', name: 'Ada', phone: '+2348000000000', email: 'ada@test.com' },
  { entity: 'inventory', externalRef: 'INV-1', productRef: 'EXT-P1', quantity: 12, lowStockThreshold: 5 },
  { entity: 'order', externalRef: 'O-1', customerRef: 'C-1', items: 'EXT-P1:2', discount: 200 },
])

describe('runConnectorSync — guards', () => {
  it('rejects an unsupported direction', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)
    await expect(
      runConnectorSync({ admin: client, businessId: BUSINESS, connectionId: 'conn-1', source: FULL_PAYLOAD, direction: 'qotan_to_source', preview: false }),
    ).rejects.toBeInstanceOf(ConnectorNotSupportedError)
  })

  it('rejects an empty source payload', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)
    await expect(
      runConnectorSync({ admin: client, businessId: BUSINESS, connectionId: 'conn-1', source: { text: '', format: 'json' }, direction: 'source_to_qotan', preview: false }),
    ).rejects.toBeInstanceOf(ConnectorInputError)
  })

  it('rejects a missing connection and a connection of another business', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)
    seedConnection(store, { business_id: 'b-other', connector_type: 'csv', id: 'conn-other', status: 'connected', enabled: true })

    await expect(
      runConnectorSync({ admin: client, businessId: BUSINESS, connectionId: 'missing', source: FULL_PAYLOAD, direction: 'source_to_qotan', preview: false }),
    ).rejects.toBeInstanceOf(ConnectorConnectionError)

    await expect(
      runConnectorSync({ admin: client, businessId: BUSINESS, connectionId: 'conn-other', source: FULL_PAYLOAD, direction: 'source_to_qotan', preview: false }),
    ).rejects.toBeInstanceOf(ConnectorConnectionError)
  })

  it('rejects a disabled connection with a 403', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store, { enabled: false })
    await expect(
      runConnectorSync({ admin: client, businessId: BUSINESS, connectionId: 'conn-1', source: FULL_PAYLOAD, direction: 'source_to_qotan', preview: false }),
    ).rejects.toMatchObject({ code: 'CONNECTOR_DISABLED', statusCode: 403 })
  })

  it('rejects a connection that is not connected', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store, { status: 'configuring' })
    await expect(
      runConnectorSync({ admin: client, businessId: BUSINESS, connectionId: 'conn-1', source: FULL_PAYLOAD, direction: 'source_to_qotan', preview: false }),
    ).rejects.toMatchObject({ code: 'CONNECTOR_NOT_CONNECTED', statusCode: 403 })
  })

  it('rejects a connector type with no registered adapter', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)
    clearConnectorRegistry()
    try {
      await expect(
        runConnectorSync({ admin: client, businessId: BUSINESS, connectionId: 'conn-1', source: FULL_PAYLOAD, direction: 'source_to_qotan', preview: false }),
      ).rejects.toBeInstanceOf(ConnectorNotSupportedError)
    } finally {
      registerConnector(csvConnector)
    }
  })

  it('rejects a malformed payload', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)
    await expect(
      runConnectorSync({
        admin: client,
        businessId: BUSINESS,
        connectionId: 'conn-1',
        source: sourceJson([{ entity: 'pets', externalRef: 'X', name: 'Rex' }]),
        direction: 'source_to_qotan',
        preview: false,
      }),
    ).rejects.toBeInstanceOf(ConnectorInputError)
  })

  it('rejects a payload with no records', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)
    await expect(
      runConnectorSync({ admin: client, businessId: BUSINESS, connectionId: 'conn-1', source: sourceJson([]), direction: 'source_to_qotan', preview: false }),
    ).rejects.toBeInstanceOf(ConnectorInputError)
  })

  it('rejects a payload exceeding the per-job record cap', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)
    const many = Array.from({ length: 2001 }, (_, i) => ({ entity: 'product', externalRef: `P${i}`, name: `P ${i}`, price: 100 }))
    await expect(
      runConnectorSync({ admin: client, businessId: BUSINESS, connectionId: 'conn-1', source: sourceJson(many), direction: 'source_to_qotan', preview: false }),
    ).rejects.toBeInstanceOf(ConnectorInputError)
  })
})

describe('runConnectorSync — preview', () => {
  it('previews without persisting canonical data or records', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)

    const result = await runConnectorSync({
      admin: client,
      businessId: BUSINESS,
      connectionId: 'conn-1',
      source: FULL_PAYLOAD,
      direction: 'source_to_qotan',
      preview: true,
      actor: 'user-1',
    })

    expect(result.job).toMatchObject({
      preview: true,
      status: 'completed',
      recordsDiscovered: 4,
      recordsAccepted: 4,
      recordsRejected: 0,
      recordsReview: 0,
    })
    expect(result.records).toHaveLength(4)
    expect(result.records.every((r) => r.status === 'accepted')).toBe(true)

    expect(store.products).toHaveLength(0)
    expect(store.customers).toHaveLength(0)
    expect(store.inventory).toHaveLength(0)
    expect(store.orders).toHaveLength(0)
    expect(store.connectorSyncRecords).toHaveLength(0)
    expect(store.connectorConnections[0].last_sync_at).toBeNull()

    expect(store.connectorSyncJobs).toHaveLength(1)
    expect(store.connectorSyncJobs[0].status).toBe('completed')
    expect(store.connectorSyncJobs[0].preview).toBe(true)

    const actions = store.auditLogs.map((row) => row.action)
    expect(actions).toContain('connector.sync_previewed')
    expect(actions).toContain('connector.sync_completed')
  })

  it('preview reports review-classified records', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)
    const payload = sourceJson([{ entity: 'product', externalRef: 'P1', name: 'Freebie', price: 0 }])

    const result = await runConnectorSync({
      admin: client,
      businessId: BUSINESS,
      connectionId: 'conn-1',
      source: payload,
      direction: 'source_to_qotan',
      preview: true,
    })

    expect(result.job.recordsReview).toBe(1)
    expect(result.records[0].status).toBe('review')
    expect(store.products).toHaveLength(0)
  })
})

describe('runConnectorSync — import', () => {
  it('imports products, customers, inventory and orders in dependency order', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)

    const result = await runConnectorSync({
      admin: client,
      businessId: BUSINESS,
      connectionId: 'conn-1',
      source: FULL_PAYLOAD,
      direction: 'source_to_qotan',
      preview: false,
      actor: 'user-1',
    })

    expect(result.job).toMatchObject({ status: 'completed', recordsDiscovered: 4, recordsAccepted: 4, recordsUpdated: 1 })

    expect(store.products).toHaveLength(1)
    expect(store.products[0]).toMatchObject({ name: 'Jollof Rice', sku: 'JLR-001', price: 3500, status: 'active', availability: 'available' })
    expect(store.categories).toHaveLength(1)
    expect(store.categories[0].name).toBe('Food')

    expect(store.customers).toHaveLength(1)
    expect(store.customers[0]).toMatchObject({ name: 'Ada', phone: '+2348000000000', email: 'ada@test.com' })

    expect(store.inventory).toHaveLength(1)
    expect(store.inventory[0]).toMatchObject({ product_id: store.products[0].id, quantity: 12, low_stock_threshold: 5 })

    expect(store.orders).toHaveLength(1)
    expect(store.orders[0]).toMatchObject({ customer_id: store.customers[0].id, subtotal: 7000, discount: 200, total: 6800, status: 'pending' })
    expect(store.orderItems).toHaveLength(1)
    expect(store.orderItems[0]).toMatchObject({ product_id: store.products[0].id, quantity: 2, unit_price: 3500, subtotal: 7000 })

    expect(store.connectorSyncRecords).toHaveLength(4)
    expect(store.connectorSyncRecords.every((row) => row.status === 'accepted')).toBe(true)
    expect(store.connectorSyncRecords.every((row) => row.external_ref)).toBe(true)

    expect(store.connectorConnections[0]).toMatchObject({ last_sync_status: 'completed' })
    expect(store.connectorConnections[0].last_sync_at).not.toBeNull()

    const actions = store.auditLogs.map((row) => row.action)
    expect(actions).toContain('connector.sync_started')
    expect(actions).toContain('connector.sync_completed')
  })

  it('stores sanitized payloads — never raw refs or provider fields', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)

    await runConnectorSync({
      admin: client,
      businessId: BUSINESS,
      connectionId: 'conn-1',
      source: FULL_PAYLOAD,
      direction: 'source_to_qotan',
      preview: false,
    })

    const byEntity = Object.fromEntries(store.connectorSyncRecords.map((row) => [row.entity_type, row.payload as Record<string, unknown>]))
    expect(byEntity.product).not.toHaveProperty('externalRef')
    expect(byEntity.customer).not.toHaveProperty('externalRef')
    expect(byEntity.order).toMatchObject({ discount: 200, items: [{ quantity: 2 }] })
    expect(byEntity.order).not.toHaveProperty('customerExternalRef')
    expect(byEntity.inventory).not.toHaveProperty('productExternalRef')
  })

  it('is idempotent for products, customers and inventory, and appends new orders', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)
    const opts = { admin: client, businessId: BUSINESS, connectionId: 'conn-1', source: FULL_PAYLOAD, direction: 'source_to_qotan' as const, preview: false }

    await runConnectorSync(opts)
    const second = await runConnectorSync(opts)

    expect(store.products).toHaveLength(1)
    expect(store.customers).toHaveLength(1)
    expect(store.inventory).toHaveLength(1)
    expect(store.orders).toHaveLength(2)
    expect(second.job.recordsAccepted).toBe(4)
    expect(second.job.recordsUpdated).toBe(3)
  })

  it('marks review-classified records as review and skips canonical writes', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)
    const payload = sourceJson([{ entity: 'product', externalRef: 'P1', name: 'Freebie', price: 0 }])

    const result = await runConnectorSync({
      admin: client,
      businessId: BUSINESS,
      connectionId: 'conn-1',
      source: payload,
      direction: 'source_to_qotan',
      preview: false,
    })

    expect(result.job.recordsReview).toBe(1)
    expect(result.records[0].status).toBe('review')
    expect(store.products).toHaveLength(0)
    expect(store.connectorSyncRecords).toHaveLength(1)
    expect(store.connectorSyncRecords[0].status).toBe('review')
    expect(store.auditLogs.map((row) => row.action)).toContain('connector.sync_records_review')
  })

  it('marks invalid records as rejected without touching canonical data', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)
    const payload = sourceJson([{ entity: 'product', externalRef: 'P1', name: '  ', price: 100 }])

    const result = await runConnectorSync({
      admin: client,
      businessId: BUSINESS,
      connectionId: 'conn-1',
      source: payload,
      direction: 'source_to_qotan',
      preview: false,
    })

    expect(result.job.recordsRejected).toBe(1)
    expect(result.records[0].status).toBe('rejected')
    expect(store.products).toHaveLength(0)
    expect(store.connectorSyncRecords[0].status).toBe('rejected')
    expect(store.connectorSyncRecords[0].validation_errors).toContainEqual({ field: 'name', message: 'name is required.' })
  })

  it('skips inventory and orders referencing unknown products, with conflicts', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)
    const payload = sourceJson([
      { entity: 'inventory', externalRef: 'INV-1', productRef: 'GHOST-P', quantity: 5 },
      { entity: 'order', externalRef: 'O-1', customerRef: 'C-1', items: 'GHOST-P:1' },
    ])

    const result = await runConnectorSync({
      admin: client,
      businessId: BUSINESS,
      connectionId: 'conn-1',
      source: payload,
      direction: 'source_to_qotan',
      preview: false,
    })

    expect(result.job.recordsAccepted).toBe(0)
    expect(result.job.recordsRejected).toBe(0)
    expect(result.records.map((r) => r.status)).toEqual(['skipped', 'skipped'])
    expect(result.records.every((r) => r.conflicts.length > 0)).toBe(true)

    expect(store.products).toHaveLength(0)
    expect(store.inventory).toHaveLength(0)
    expect(store.orders).toHaveLength(0)
    expect(store.connectorSyncRecords).toHaveLength(2)
    expect(store.connectorSyncRecords.every((row) => row.status === 'skipped')).toBe(true)
    expect(store.connectorSyncRecords.every((row) => (row.conflicts as unknown[]).length > 0)).toBe(true)
  })

  it('converts a canonical RPC failure into a rejected record and completes the job', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)
    const admin: ConnectorDb = {
      ...client,
      async rpc(name, args) {
        if (name === 'connector_upsert_product_v2') return { data: null, error: { code: 'PGRST999', message: 'boom' } }
        return client.rpc(name, args)
      },
    }

    const result = await runConnectorSync({
      admin,
      businessId: BUSINESS,
      connectionId: 'conn-1',
      source: sourceJson([{ entity: 'product', externalRef: 'P1', name: 'Rice', sku: 'SKU-1', price: 100 }]),
      direction: 'source_to_qotan',
      preview: false,
    })

    expect(result.job.status).toBe('completed')
    expect(result.job.recordsRejected).toBe(1)
    expect(result.records[0].status).toBe('rejected')
    expect(result.records[0].validationErrors).toEqual([{ field: 'canonical', message: 'RPC_ERROR' }])
    expect(store.products).toHaveLength(0)
  })

  it('fails the job and the connection when record persistence fails', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)
    const admin: ConnectorDb = {
      ...client,
      from(table: string) {
        if (table === 'connector_sync_records') {
          return {
            insert: () => Promise.resolve({ data: null, error: { code: 'PGRST999', message: 'insert boom' } }),
          }
        }
        return client.from(table)
      },
    }

    await expect(
      runConnectorSync({
        admin,
        businessId: BUSINESS,
        connectionId: 'conn-1',
        source: FULL_PAYLOAD,
        direction: 'source_to_qotan',
        preview: false,
      }),
    ).rejects.toBeInstanceOf(ConnectorSyncError)

    expect(store.connectorSyncJobs[0].status).toBe('failed')
    expect(store.connectorSyncJobs[0].error).toMatchObject({ code: 'CONNECTOR_SYNC_FAILED' })
    expect(store.connectorConnections[0]).toMatchObject({ last_sync_status: 'failed' })
    expect(store.connectorConnections[0].last_error).not.toBeNull()
    expect(store.auditLogs.map((row) => row.action)).toContain('connector.sync_failed')
  })

  it('never writes external refs into audit events', async () => {
    const { client, store } = createFakeConnectorClient()
    connectedConnection(store)

    await runConnectorSync({
      admin: client,
      businessId: BUSINESS,
      connectionId: 'conn-1',
      source: FULL_PAYLOAD,
      direction: 'source_to_qotan',
      preview: false,
    })

    expect(JSON.stringify(store.auditLogs)).not.toContain('EXT-P1')
    expect(JSON.stringify(store.auditLogs)).not.toContain('C-1')
    expect(JSON.stringify(store.auditLogs)).not.toContain('O-1')
  })
})

describe('mapJobRow / mapRecordRow', () => {
  it('maps a job row into a safe summary', () => {
    const summary = mapJobRow({
      id: 'j-1',
      connection_id: 'conn-1',
      connector_type: 'csv',
      direction: 'source_to_qotan',
      status: 'failed',
      preview: false,
      records_discovered: 5,
      records_accepted: 2,
      records_updated: 1,
      records_rejected: 1,
      records_review: 1,
      error: { code: 'CONNECTOR_SYNC_FAILED', message: 'boom' },
      started_at: '2026-01-01T00:00:00.000Z',
      completed_at: '2026-01-01T00:00:01.000Z',
      created_at: '2026-01-01T00:00:00.000Z',
    })

    expect(summary).toMatchObject({
      id: 'j-1',
      status: 'failed',
      recordsDiscovered: 5,
      recordsAccepted: 2,
      recordsUpdated: 1,
      recordsRejected: 1,
      recordsReview: 1,
      error: { code: 'CONNECTOR_SYNC_FAILED', message: 'boom' },
    })
  })

  it('maps a record row into a summary without external refs', () => {
    const summary = mapRecordRow({
      id: 'r-1',
      entity_type: 'inventory',
      status: 'skipped',
      action: 'skip',
      validation_errors: [],
      conflicts: [{ message: 'Product "X" is not known to this connection.' }],
      canonical_target_id: null,
      created_at: '2026-01-01T00:00:00.000Z',
    })

    expect(summary).toMatchObject({
      entityType: 'inventory',
      status: 'skipped',
      conflicts: ['Product "X" is not known to this connection.'],
      canonicalTargetId: null,
    })
    expect(summary).not.toHaveProperty('externalRef')
  })
})
