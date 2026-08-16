import { describe, expect, it } from 'vitest'

import {
  createConnectorConnection,
  deleteConnectorConnection,
  getConnectorConnection,
  getConnectorConnectionById,
  listConnectorConnections,
  setConnectorConnectionStatus,
  updateConnectorConnection,
} from '@/lib/connectors/connection'
import { ConnectorConnectionError, ConnectorInputError } from '@/lib/connectors/errors'
import { createFakeConnectorClient, seedConnection, seedSyncJob } from '@/tests/helpers/fake-supabase-connectors'

const BUSINESS = 'b-1'

describe('createConnectorConnection', () => {
  it('creates a configuring connection with a default display name', async () => {
    const { client, store } = createFakeConnectorClient()

    const connection = await createConnectorConnection(client, client, BUSINESS, { connectorType: 'csv' }, 'user-1')

    expect(connection).toMatchObject({
      businessId: BUSINESS,
      connectorType: 'csv',
      displayName: 'csv',
      status: 'configuring',
      enabled: true,
      configMetadata: {},
      authSecretId: null,
    })
    expect(store.connectorConnections).toHaveLength(1)
    expect(store.auditLogs.map((row) => row.action)).toContain('connector.connection_created')
  })

  it('trims the display name', async () => {
    const { client } = createFakeConnectorClient()
    const connection = await createConnectorConnection(client, client, BUSINESS, { connectorType: 'csv', displayName: '  My Store  ' }, null)
    expect(connection.displayName).toBe('My Store')
  })

  it('rejects an unsupported connector type', async () => {
    const { client } = createFakeConnectorClient()
    await expect(
      createConnectorConnection(client, client, BUSINESS, { connectorType: 'nope' as never }, null),
    ).rejects.toBeInstanceOf(ConnectorInputError)
  })

  it('rejects an empty or oversized display name', async () => {
    const { client } = createFakeConnectorClient()
    await expect(createConnectorConnection(client, client, BUSINESS, { connectorType: 'csv', displayName: '   ' }, null)).rejects.toBeInstanceOf(
      ConnectorInputError,
    )
    await expect(
      createConnectorConnection(client, client, BUSINESS, { connectorType: 'csv', displayName: 'x'.repeat(201) }, null),
    ).rejects.toBeInstanceOf(ConnectorInputError)
  })
})

describe('listConnectorConnections / getConnectorConnection / getConnectorConnectionById', () => {
  it('lists only this business, ordered by creation', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', display_name: 'First', id: 'a' })
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', display_name: 'Second', id: 'b' })
    seedConnection(store, { business_id: 'b-other', connector_type: 'csv', display_name: 'Other', id: 'c' })

    const rows = await listConnectorConnections(client, BUSINESS)
    expect(rows.map((row) => row.id)).toEqual(['a', 'b'])
  })

  it('gets a connection by business + id, and null when absent', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', id: 'a' })

    expect((await getConnectorConnection(client, BUSINESS, 'a'))?.id).toBe('a')
    expect(await getConnectorConnection(client, BUSINESS, 'missing')).toBeNull()
    expect(await getConnectorConnection(client, 'b-other', 'a')).toBeNull()
  })

  it('gets a connection by id only (admin lookup)', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', id: 'a' })

    expect((await getConnectorConnectionById(client, 'a'))?.id).toBe('a')
    expect(await getConnectorConnectionById(client, 'missing')).toBeNull()
  })
})

describe('updateConnectorConnection', () => {
  it('updates the display name and enabled flag, and audits the changes', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', id: 'a', enabled: true })

    const updated = await updateConnectorConnection(client, client, BUSINESS, 'a', { displayName: 'Renamed', enabled: false }, 'user-1')

    expect(updated).toMatchObject({ displayName: 'Renamed', enabled: false })
    const actions = store.auditLogs.map((row) => row.action)
    expect(actions).toContain('connector.connection_updated')
    expect(actions).toContain('connector.connection_disabled')
  })

  it('throws when the connection is not found', async () => {
    const { client } = createFakeConnectorClient()
    await expect(updateConnectorConnection(client, client, BUSINESS, 'missing', { displayName: 'X' }, null)).rejects.toBeInstanceOf(
      ConnectorConnectionError,
    )
  })

  it('returns the connection unchanged when nothing to update', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', id: 'a' })

    const result = await updateConnectorConnection(client, client, BUSINESS, 'a', {}, null)
    expect(result.id).toBe('a')
    expect(store.auditLogs).toHaveLength(0)
  })
})

describe('setConnectorConnectionStatus', () => {
  it('moves configuring -> connected and clears errors', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', id: 'a', status: 'configuring', last_error: 'old' })

    const updated = await setConnectorConnectionStatus(client, client, BUSINESS, 'a', { status: 'connected' }, 'user-1')
    expect(updated.status).toBe('connected')
    expect(updated.lastError).toBeNull()
    expect(store.auditLogs.map((row) => row.action)).toContain('connector.connection_connected')
  })

  it('moves connected -> error and records the error text', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', id: 'a', status: 'connected' })

    const updated = await setConnectorConnectionStatus(client, client, BUSINESS, 'a', { status: 'error', lastError: 'sync failed' }, null)
    expect(updated.status).toBe('error')
    expect(updated.lastError).toBe('sync failed')
    expect(updated.lastErrorAt).not.toBeNull()
    expect(store.auditLogs.map((row) => row.action)).toContain('connector.connection_error')
  })

  it('rejects an illegal transition', async () => {
    const { client } = createFakeConnectorClient()
    seedConnection(client.store, { business_id: BUSINESS, connector_type: 'csv', id: 'a', status: 'connected' })

    await expect(setConnectorConnectionStatus(client, client, BUSINESS, 'a', { status: 'configuring' }, null)).rejects.toBeInstanceOf(
      ConnectorInputError,
    )
  })

  it('allows disabled -> disconnected and configuring', async () => {
    const { client } = createFakeConnectorClient()
    seedConnection(client.store, { business_id: BUSINESS, connector_type: 'csv', id: 'a', status: 'disabled' })

    expect((await setConnectorConnectionStatus(client, client, BUSINESS, 'a', { status: 'disconnected' }, null)).status).toBe('disconnected')
    expect((await setConnectorConnectionStatus(client, client, BUSINESS, 'a', { status: 'configuring' }, null)).status).toBe('configuring')
  })

  it('throws when the connection is not found', async () => {
    const { client } = createFakeConnectorClient()
    await expect(setConnectorConnectionStatus(client, client, BUSINESS, 'missing', { status: 'connected' }, null)).rejects.toBeInstanceOf(
      ConnectorConnectionError,
    )
  })
})

describe('deleteConnectorConnection', () => {
  it('deletes the connection and audits it', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', id: 'a' })

    await deleteConnectorConnection(client, client, BUSINESS, 'a', 'user-1')

    expect(store.connectorConnections).toHaveLength(0)
    expect(store.auditLogs.map((row) => row.action)).toContain('connector.connection_deleted')
  })

  it('blocks deletion while jobs are pending or running', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', id: 'a' })
    seedSyncJob(store, { business_id: BUSINESS, connection_id: 'a', status: 'running', id: 'j-1' })

    await expect(deleteConnectorConnection(client, client, BUSINESS, 'a', null)).rejects.toMatchObject({
      code: 'CONNECTOR_DELETE_ACTIVE_JOBS',
      statusCode: 409,
    })
  })

  it('allows deletion once jobs have finished', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', id: 'a' })
    seedSyncJob(store, { business_id: BUSINESS, connection_id: 'a', status: 'completed', id: 'j-1' })

    await deleteConnectorConnection(client, client, BUSINESS, 'a', null)
    expect(store.connectorConnections).toHaveLength(0)
  })

  it('throws when the connection is not found', async () => {
    const { client } = createFakeConnectorClient()
    await expect(deleteConnectorConnection(client, client, BUSINESS, 'missing', null)).rejects.toBeInstanceOf(ConnectorConnectionError)
  })
})
