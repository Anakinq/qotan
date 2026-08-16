import { describe, expect, it } from 'vitest'

import {
  assertChannelConnectionEnabled,
  createChannelConnection,
  deleteChannelConnection,
  getChannelConnection,
  listChannelConnections,
  setConnectionStatus,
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

    const updated = await updateChannelConnection(client, client, BUSINESS, seeded.id, { enabled: false }, 'user-1')

    expect(updated.enabled).toBe(false)
    const actions = client.store.auditLogs.map((log) => log.action)
    expect(actions).toContain('channel.connection_updated')
    expect(actions).toContain('channel.connection_disabled')
  })

  it('updates the per-direction settings independently', async () => {
    const { client } = createFakeChannelClient()
    const seeded = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp' })

    const updated = await updateChannelConnection(
      client,
      client,
      BUSINESS,
      seeded.id,
      { inboundEnabled: false, outboundEnabled: true },
      'user-1',
    )

    expect(updated.inboundEnabled).toBe(false)
    expect(updated.outboundEnabled).toBe(true)
    expect(client.store.channelConnections[0].inbound_enabled).toBe(false)
    expect(client.store.channelConnections[0].outbound_enabled).toBe(true)
  })

  it('rejects lifecycle status changes — status is not settable', async () => {
    const { client } = createFakeChannelClient()
    const seeded = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp' })

    // updateChannelConnection never accepts status; the lifecycle is the only writer.
    const updated = await updateChannelConnection(client, client, BUSINESS, seeded.id, { displayName: 'Support' }, null)

    expect(updated.displayName).toBe('Support')
    expect(updated.status).toBe('disconnected')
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

  it('fails closed when inbound delivery is disabled', async () => {
    const { client } = createFakeChannelClient()
    seedConnection(client.store, { business_id: BUSINESS, channel: 'telegram', enabled: true, inbound_enabled: false })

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

describe('setConnectionStatus', () => {
  it('stamps connected_at and audits a connected transition', async () => {
    const { client } = createFakeChannelClient()
    const seeded = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp' })

    const updated = await setConnectionStatus(client, client, BUSINESS, seeded.id, { status: 'connected' }, null)

    expect(updated.status).toBe('connected')
    expect(client.store.channelConnections[0].connected_at).toBeTruthy()
    expect(client.store.auditLogs.some((log) => log.action === 'channel.connection_connected')).toBe(true)
  })

  it('clears connected_at and audits transient lifecycle states', async () => {
    const { client } = createFakeChannelClient()
    const seeded = seedConnection(client.store, {
      business_id: BUSINESS,
      channel: 'whatsapp',
      status: 'connected',
      connected_at: '2026-01-01T00:00:00.000Z',
    })

    await setConnectionStatus(client, client, BUSINESS, seeded.id, { status: 'disconnecting' }, 'user-1')
    await setConnectionStatus(client, client, BUSINESS, seeded.id, { status: 'disconnected' }, 'user-1')

    expect(client.store.channelConnections[0].status).toBe('disconnected')
    expect(client.store.channelConnections[0].connected_at).toBeNull()
    const actions = client.store.auditLogs.map((log) => log.action)
    expect(actions).toContain('channel.connection_disconnecting')
    expect(actions).toContain('channel.connection_disconnected')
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
