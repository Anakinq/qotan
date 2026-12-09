import { describe, expect, it } from 'vitest'

import { ChannelSecretError } from '@/lib/channels/errors'
import {
  bindChannelMetaAppSecret,
  bindChannelSecret,
  getChannelMetaAppSecret,
  getChannelSecret,
  writeChannelMetaAppSecret,
  writeChannelSecret,
} from '@/lib/channels/secrets'
import { createFakeChannelClient, seedConnection } from '@/tests/helpers/fake-supabase-channels'

const BUSINESS = 'bus-1'

describe('writeChannelSecret', () => {
  it('stores the secret in Vault and returns a secret id', async () => {
    const { client } = createFakeChannelClient()

    const secretId = await writeChannelSecret(client, 'conn-1', 'super-secret-token')

    expect(secretId).toBeTruthy()
    expect(client.store.secrets.get(secretId)).toBe('super-secret-token')
  })

  it('throws a typed error when the RPC fails', async () => {
    const { client } = createFakeChannelClient()
    const broken = { ...client, rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'missing' } }) } as typeof client

    await expect(writeChannelSecret(broken, 'conn-1', 'secret')).rejects.toThrow(ChannelSecretError)
  })
})

describe('bindChannelSecret', () => {
  it('binds the secret reference to the connection', async () => {
    const { client } = createFakeChannelClient()
    const connection = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp' })

    await bindChannelSecret(client, connection.id, 'secret-1')

    expect(client.store.channelConnections[0].webhook_secret_id).toBe('secret-1')
  })

  it('clears the reference with null', async () => {
    const { client } = createFakeChannelClient()
    const connection = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp', webhook_secret_id: 'secret-1' })

    await bindChannelSecret(client, connection.id, null)

    expect(client.store.channelConnections[0].webhook_secret_id).toBeNull()
  })
})

describe('getChannelSecret', () => {
  it('returns null when no secret is bound', async () => {
    const { client } = createFakeChannelClient()
    const connection = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp' })

    expect(await getChannelSecret(client, connection.id)).toBeNull()
  })

  it('round-trips the bound secret', async () => {
    const { client } = createFakeChannelClient()
    const connection = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp' })

    const secretId = await writeChannelSecret(client, connection.id, 'vault-kept-secret')
    await bindChannelSecret(client, connection.id, secretId)

    expect(await getChannelSecret(client, connection.id)).toBe('vault-kept-secret')
  })

  it('returns null for an unknown connection', async () => {
    const { client } = createFakeChannelClient()

    expect(await getChannelSecret(client, 'missing')).toBeNull()
  })
})

describe('Meta App Secret storage', () => {
  it('keeps the App Secret separate from the webhook verify token', async () => {
    const { client } = createFakeChannelClient()
    const connection = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp' })

    const verifyTokenId = await writeChannelSecret(client, connection.id, 'get-verify-token')
    const appSecretId = await writeChannelMetaAppSecret(client, connection.id, 'post-app-secret')
    await bindChannelSecret(client, connection.id, verifyTokenId)
    await bindChannelMetaAppSecret(client, connection.id, appSecretId)

    expect(verifyTokenId).not.toBe(appSecretId)
    expect(client.store.channelConnections[0].webhook_secret_id).toBe(verifyTokenId)
    expect(client.store.channelConnections[0].meta_app_secret_id).toBe(appSecretId)
    expect(await getChannelSecret(client, connection.id)).toBe('get-verify-token')
    expect(await getChannelMetaAppSecret(client, connection.id)).toBe('post-app-secret')
  })
})
