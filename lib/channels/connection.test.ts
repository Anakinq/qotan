import { describe, expect, it } from 'vitest'

import {
  assertChannelConnectionEnabled,
  createChannelConnection,
  deleteChannelConnection,
  getChannelConnection,
  listChannelConnections,
  updateChannelConnection,
} from '@/lib/channels/connection'
import { ChannelDisabledError, ChannelInputError } from '@/lib/channels/errors'
import { createFakeChannelClient, seedConnection } from '@/tests/helpers/fake-supabase-channels'

const BUSINESS = 'bus-1'

describe('listChannelConnections', () => {
  it('lists only the given business connections', async () => {
    const { client } = createFakeChannelClient()
    seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp' })
    seedConnection(client.store, { business_id: BUSINESS, channel: 'telegram' })
    seedConnection(client.store, { business_id: 'other-bus', channel: 'whatsapp' })

    const rows = await listChannelConnections(client, BUSINESS)
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row.channel).sort()).toEqual(['telegram', 'whatsapp'])
  })
})

describe('createChannelConnection', () => {
  it('creates a connection and audits the event', async () => {
    const { client } = createFakeChannelClient()

    const connection = await createChannelConnection(client, client, BUSINESS, { channel: 'whatsapp', displayName: 'Support' }, 'user-1')

    expect(connection.channel).toBe('whatsapp')
    expect(connection.displayName).toBe('Support')
    expect(connection.enabled).toBe(true)
    expect(connection.status).toBe('disconnected')
    expect(client.store.auditLogs.some((log) => log.action === 'channel.connection_created' && log.actor === 'user-1')).toBe(true)
  })

  it('defaults the display name to the channel', async () => {
    const { client } = createFakeChannelClient()
    const connection = await createChannelConnection(client, client, BUSINESS, { channel: 'telegram' }, null)
    expect(connection.displayName).toBe('telegram')
  })

  it('rejects an unsupported channel', async () => {
    const { client } = createFakeChannelClient()
    await expect(
      createChannelConnection(client, client, BUSINESS, { channel: 'signal' as never }, null),
    ).rejects.toThrow(ChannelInputError)
  })

  it('rejects an oversized display name', async () => {
    const { client } = createFakeChannelClient()
    await expect(
      createChannelConnection(client, client, BUSINESS, { channel: 'web', displayName: 'x'.repeat(201) }, null),
    ).rejects.toThrow(ChannelInputError)
  })

  it('rejects a duplicate business+channel with a 409-style error', async () => {
    const { client } = createFakeChannelClient()
    await createChannelConnection(client, client, BUSINESS, { channel: 'whatsapp' }, null)

    await expect(createChannelConnection(client, client, BUSINESS, { channel: 'whatsapp' }, null)).rejects.toMatchObject({
      code: 'CHANNEL_CONNECTION_EXISTS',
      statusCode: 409,
    })
  })
})

describe('updateChannelConnection', () => {
  it('updates fields and audits enable/disable transitions', async () => {
    const { client } = createFakeChannelClient()
    const seeded = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp' })

    const updated = await updateChannelConnection(client, client, BUSINESS, seeded.id, { enabled: false, status: 'error' }, 'user-1')

    expect(updated.enabled).toBe(false)
    expect(updated.status).toBe('error')
    const actions = client.store.auditLogs.map((log) => log.action)
    expect(actions).toContain('channel.connection_updated')
    expect(actions).toContain('channel.connection_disabled')
    expect(actions).toContain('channel.connection_disconnected')
  })

  it('sets connected_at when transitioning to connected', async () => {
    const { client } = createFakeChannelClient()
    const seeded = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp' })

    const updated = await updateChannelConnection(client, client, BUSINESS, seeded.id, { status: 'connected' }, null)

    expect(updated.status).toBe('connected')
    expect(client.store.channelConnections[0].connected_at).toBeTruthy()
    expect(client.store.auditLogs.some((log) => log.action === 'channel.connection_connected')).toBe(true)
  })

  it('throws for a missing connection', async () => {
    const { client } = createFakeChannelClient()
    await expect(updateChannelConnection(client, client, BUSINESS, 'missing', { enabled: false }, null)).rejects.toMatchObject({
      code: 'CHANNEL_CONNECTION_NOT_FOUND',
    })
  })
})

describe('deleteChannelConnection', () => {
  it('deletes and audits the event', async () => {
    const { client } = createFakeChannelClient()
    const seeded = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp' })

    await deleteChannelConnection(client, client, BUSINESS, seeded.id, 'user-1')

    expect(client.store.channelConnections).toHaveLength(0)
    expect(client.store.auditLogs.some((log) => log.action === 'channel.connection_deleted')).toBe(true)
  })

  it('throws for a missing connection', async () => {
    const { client } = createFakeChannelClient()
    await expect(deleteChannelConnection(client, client, BUSINESS, 'missing', null)).rejects.toMatchObject({
      code: 'CHANNEL_CONNECTION_NOT_FOUND',
    })
  })
})

describe('assertChannelConnectionEnabled', () => {
  it('returns the connection when configured and enabled', async () => {
    const { client } = createFakeChannelClient()
    const seeded = seedConnection(client.store, { business_id: BUSINESS, channel: 'telegram', enabled: true })

    const connection = await assertChannelConnectionEnabled(client, BUSINESS, 'telegram')
    expect(connection.id).toBe(seeded.id)
  })

  it('fails closed when the connection is disabled', async () => {
    const { client } = createFakeChannelClient()
    seedConnection(client.store, { business_id: BUSINESS, channel: 'telegram', enabled: false })

    await expect(assertChannelConnectionEnabled(client, BUSINESS, 'telegram')).rejects.toThrow(ChannelDisabledError)
  })

  it('fails closed when the connection does not exist', async () => {
    const { client } = createFakeChannelClient()
    await expect(assertChannelConnectionEnabled(client, BUSINESS, 'email')).rejects.toThrow(ChannelDisabledError)
  })

  it('fails closed for a different business', async () => {
    const { client } = createFakeChannelClient()
    seedConnection(client.store, { business_id: 'other-bus', channel: 'whatsapp', enabled: true })

    await expect(assertChannelConnectionEnabled(client, BUSINESS, 'whatsapp')).rejects.toThrow(ChannelDisabledError)
  })
})

describe('getChannelConnection', () => {
  it('scopes the lookup to the business', async () => {
    const { client } = createFakeChannelClient()
    const seeded = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp' })

    expect(await getChannelConnection(client, BUSINESS, seeded.id)).not.toBeNull()
    expect(await getChannelConnection(client, 'other-bus', seeded.id)).toBeNull()
  })
})
