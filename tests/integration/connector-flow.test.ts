/**
 * Connector lifecycle flow (Phase 5) — real services over the in-memory fake
 * of migration 015's schema. Walks one connection through the whole journey:
 * create -> store credentials -> connect -> preview -> import (twice, for
 * idempotency) -> inspect jobs -> rename -> disconnect -> delete.
 */

import { describe, expect, it } from 'vitest'

import '@/lib/connectors'
import {
  createConnectorConnection,
  deleteConnectorConnection,
  getConnectorConnection,
  setConnectorConnectionStatus,
  updateConnectorConnection,
} from '@/lib/connectors/connection'
import { setConnectorConnectionCredentials } from '@/lib/connectors/credentials'
import { runConnectorSync } from '@/lib/connectors/pipeline'
import type { ConnectorSourceInput } from '@/lib/connectors/types'
import { createFakeConnectorClient, seedSyncJob } from '@/tests/helpers/fake-supabase-connectors'

const BUSINESS = 'b-1'

const FULL_PAYLOAD: ConnectorSourceInput = {
  format: 'json',
  text: JSON.stringify([
    { entity: 'product', externalRef: 'EXT-P1', name: 'Jollof Rice', sku: 'JLR-001', price: 3500, currency: 'NGN', category: 'Food' },
    { entity: 'customer', externalRef: 'C-1', name: 'Ada', phone: '+2348000000000', email: 'ada@test.com' },
    { entity: 'inventory', externalRef: 'INV-1', productRef: 'EXT-P1', quantity: 12, lowStockThreshold: 5 },
    { entity: 'order', externalRef: 'O-1', customerRef: 'C-1', items: 'EXT-P1:2', discount: 200 },
  ]),
}

describe('connector lifecycle flow (Phase 5)', () => {
  it('walks one connection through the complete lifecycle', async () => {
    const { client, store } = createFakeConnectorClient()

    // Create (configuring by default).
    const created = await createConnectorConnection(client, client, BUSINESS, {
      connectorType: 'csv',
      displayName: 'My CSV Store',
    }, 'user-1')
    expect(created).toMatchObject({ status: 'configuring', enabled: true, connectorType: 'csv' })
    const connectionId = created.id

    // Store credentials — never echoed into the row or audit trail.
    await setConnectorConnectionCredentials(client, BUSINESS, connectionId, { apiKey: 'sk-live-abc-123' }, 'user-1')
    expect(store.connectorConnections[0].auth_secret_id).not.toBeNull()
    expect(JSON.stringify(store.auditLogs)).not.toContain('sk-live-abc-123')

    // Connect (server-driven transition).
    await setConnectorConnectionStatus(client, client, BUSINESS, connectionId, { status: 'connected' }, 'user-1')
    expect((await getConnectorConnection(client, BUSINESS, connectionId))?.status).toBe('connected')

    // Preview — genuinely non-mutating.
    const preview = await runConnectorSync({
      admin: client,
      businessId: BUSINESS,
      connectionId,
      source: FULL_PAYLOAD,
      direction: 'source_to_qotan',
      preview: true,
      actor: 'user-1',
    })
    expect(preview.job.preview).toBe(true)
    expect(preview.job.recordsAccepted).toBe(4)
    expect(store.products).toHaveLength(0)
    expect(store.connectorSyncRecords).toHaveLength(0)

    // Import.
    const imported = await runConnectorSync({
      admin: client,
      businessId: BUSINESS,
      connectionId,
      source: FULL_PAYLOAD,
      direction: 'source_to_qotan',
      preview: false,
      actor: 'user-1',
    })
    expect(imported.job.status).toBe('completed')
    expect(store.products).toHaveLength(1)
    expect(store.customers).toHaveLength(1)
    expect(store.inventory).toHaveLength(1)
    expect(store.orders).toHaveLength(1)
    expect(store.connectorSyncRecords).toHaveLength(4)

    // Re-import the same source: canonical data is idempotent, one more order.
    await runConnectorSync({
      admin: client,
      businessId: BUSINESS,
      connectionId,
      source: FULL_PAYLOAD,
      direction: 'source_to_qotan',
      preview: false,
    })
    expect(store.products).toHaveLength(1)
    expect(store.customers).toHaveLength(1)
    expect(store.inventory).toHaveLength(1)
    expect(store.orders).toHaveLength(2)

    // Two sync jobs exist (one preview + two imports) and the connection is stamped.
    expect(store.connectorSyncJobs).toHaveLength(3)
    expect(store.connectorConnections[0].last_sync_status).toBe('completed')
    expect(store.connectorConnections[0].last_sync_at).not.toBeNull()

    // Job detail rows are resolvable and carry per-record outcomes.
    const importJob = store.connectorSyncJobs.find((job) => job.status === 'completed' && job.preview === false)
    const jobRecords = store.connectorSyncRecords.filter((row) => row.sync_job_id === importJob?.id)
    expect(jobRecords).toHaveLength(4)
    expect(jobRecords.every((row) => row.status === 'accepted')).toBe(true)

    // Rename.
    const renamed = await updateConnectorConnection(client, client, BUSINESS, connectionId, { displayName: 'Renamed CSV' }, 'user-1')
    expect(renamed.displayName).toBe('Renamed CSV')

    // Disconnect then delete (no jobs in flight).
    await setConnectorConnectionStatus(client, client, BUSINESS, connectionId, { status: 'disconnected' }, 'user-1')
    await deleteConnectorConnection(client, client, BUSINESS, connectionId, 'user-1')
    expect(store.connectorConnections).toHaveLength(0)

    // Full audit trail, free of secret material and external refs.
    const actions = store.auditLogs.map((entry) => entry.action)
    expect(actions).toContain('connector.connection_created')
    expect(actions).toContain('connector.secret_set')
    expect(actions).toContain('connector.connection_connected')
    expect(actions).toContain('connector.sync_previewed')
    expect(actions).toContain('connector.sync_started')
    expect(actions).toContain('connector.sync_completed')
    expect(actions).toContain('connector.connection_updated')
    expect(actions).toContain('connector.connection_disconnected')
    expect(actions).toContain('connector.connection_deleted')
    expect(JSON.stringify(store.auditLogs)).not.toContain('EXT-P1')
    expect(JSON.stringify(store.auditLogs)).not.toContain('sk-live-abc-123')
  })

  it('refuses to delete a connection while a job is in flight', async () => {
    const { client, store } = createFakeConnectorClient()
    const created = await createConnectorConnection(client, client, BUSINESS, { connectorType: 'csv' }, null)
    seedSyncJob(store, { business_id: BUSINESS, connection_id: created.id, status: 'running', id: 'job-in-flight' })

    await expect(deleteConnectorConnection(client, client, BUSINESS, created.id, null)).rejects.toMatchObject({
      code: 'CONNECTOR_DELETE_ACTIVE_JOBS',
      statusCode: 409,
    })
    expect(store.connectorConnections).toHaveLength(1)
  })

  it('a disabled connection cannot sync (fail closed)', async () => {
    const { client, store } = createFakeConnectorClient()
    const created = await createConnectorConnection(client, client, BUSINESS, { connectorType: 'csv' }, null)
    await setConnectorConnectionStatus(client, client, BUSINESS, created.id, { status: 'connected' }, null)
    await updateConnectorConnection(client, client, BUSINESS, created.id, { enabled: false }, null)

    await expect(
      runConnectorSync({
        admin: client,
        businessId: BUSINESS,
        connectionId: created.id,
        source: FULL_PAYLOAD,
        direction: 'source_to_qotan',
        preview: false,
      }),
    ).rejects.toMatchObject({ code: 'CONNECTOR_DISABLED', statusCode: 403 })
    expect(store.products).toHaveLength(0)
  })
})
