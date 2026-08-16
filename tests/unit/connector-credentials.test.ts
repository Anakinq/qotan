import { describe, expect, it } from 'vitest'

import {
  bindConnectorSecret,
  connectorSecretName,
  getConnectorCredentials,
  setConnectorConnectionCredentials,
  writeConnectorSecret,
} from '@/lib/connectors/credentials'
import { ConnectorConnectionError, ConnectorSecretError } from '@/lib/connectors/errors'
import type { ConnectorDb } from '@/lib/connectors/types'
import { createFakeConnectorClient, seedConnection } from '@/tests/helpers/fake-supabase-connectors'

const BUSINESS = 'b-1'

describe('writeConnectorSecret / bindConnectorSecret / getConnectorCredentials', () => {
  it('writes an envelope to the vault and binds the secret id', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1' })

    const secretId = (await writeConnectorSecret(client, 'conn-1', { apiKey: 'sk-live-123' })) as string

    expect(typeof secretId).toBe('string')
    expect(store.secrets.has(secretId)).toBe(true)
    expect(store.secrets.get(secretId)).toBe(JSON.stringify({ apiKey: 'sk-live-123' }))
    expect(connectorSecretName('conn-1')).toBe('connector_connection:conn-1')

    await bindConnectorSecret(client, 'conn-1', secretId)
    expect(store.connectorConnections[0].auth_secret_id).toBe(secretId)
  })

  it('rejects an oversized envelope (> 8192 chars)', async () => {
    const { client } = createFakeConnectorClient()
    await expect(writeConnectorSecret(client, 'conn-1', { apiKey: 'x'.repeat(8200) })).rejects.toBeInstanceOf(ConnectorSecretError)
  })

  it('returns null when no envelope is configured', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1' })

    expect(await getConnectorCredentials(client, 'conn-1')).toBeNull()
  })

  it('decodes a JSON-encoded envelope stored as a string', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1' })
    const secretId = await writeConnectorSecret(client, 'conn-1', { username: 'manager', password: 'hunter2' })
    await bindConnectorSecret(client, 'conn-1', secretId)

    expect(await getConnectorCredentials(client, 'conn-1')).toEqual({ username: 'manager', password: 'hunter2' })
  })

  it('decodes an envelope already returned as an object', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1' })
    const admin: ConnectorDb = {
      ...client,
      rpc: async (name, args) => {
        if (name === 'get_connector_secret') {
          return { data: { accessToken: 'tok' }, error: null }
        }
        return client.rpc(name, args)
      },
    }

    expect(await getConnectorCredentials(admin, 'conn-1')).toEqual({ accessToken: 'tok' })
  })

  it('returns null for a non-JSON envelope', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1' })
    store.secrets.set('secret-x', 'not-json-at-all')
    store.connectorConnections[0].auth_secret_id = 'secret-x'

    expect(await getConnectorCredentials(client, 'conn-1')).toBeNull()
  })
})

describe('setConnectorConnectionCredentials', () => {
  it('sets the envelope, binds it and audits a secret set', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1' })

    await setConnectorConnectionCredentials(client, BUSINESS, 'conn-1', { apiKey: 'sk-1' }, 'user-1')

    expect(store.connectorConnections[0].auth_secret_id).not.toBeNull()
    expect(store.auditLogs.map((row) => row.action)).toContain('connector.secret_set')
  })

  it('audits a rotation as a secret updated', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1', auth_secret_id: 'existing-id' })
    store.secrets.set('existing-id', JSON.stringify({ apiKey: 'old' }))

    await setConnectorConnectionCredentials(client, BUSINESS, 'conn-1', { apiKey: 'new' }, 'user-1')

    expect(store.auditLogs.map((row) => row.action)).toContain('connector.secret_updated')
  })

  it('refuses to set credentials for a connection of another business', async () => {
    const { client, store } = createFakeConnectorClient()
    seedConnection(store, { business_id: 'b-other', connector_type: 'csv', id: 'conn-1' })

    await expect(
      setConnectorConnectionCredentials(client, BUSINESS, 'conn-1', { apiKey: 'sk' }, null),
    ).rejects.toBeInstanceOf(ConnectorConnectionError)
  })

  it('refuses to set credentials for a missing connection', async () => {
    const { client } = createFakeConnectorClient()
    await expect(setConnectorConnectionCredentials(client, BUSINESS, 'missing', { apiKey: 'sk' }, null)).rejects.toBeInstanceOf(
      ConnectorConnectionError,
    )
  })
})
