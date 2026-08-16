import { describe, expect, it } from 'vitest'

import { ChannelConnectionError, ChannelInputError } from '@/lib/channels/errors'
import { assertLifecycleTransition, disconnectChannelConnection } from '@/lib/channels/lifecycle'
import { createFakeChannelClient, seedConnection } from '@/tests/helpers/fake-supabase-channels'

const BUSINESS = 'bus-1'

describe('assertLifecycleTransition', () => {
  it('allows the happy path and fail-closed verify path', () => {
    expect(() => assertLifecycleTransition('disconnected', 'configuring')).not.toThrow()
    expect(() => assertLifecycleTransition('configuring', 'connected')).not.toThrow()
    expect(() => assertLifecycleTransition('configuring', 'error')).not.toThrow()
    expect(() => assertLifecycleTransition('connected', 'disconnecting')).not.toThrow()
    expect(() => assertLifecycleTransition('disconnecting', 'disconnected')).not.toThrow()
  })

  it('rejects illegal transitions', () => {
    expect(() => assertLifecycleTransition('disconnected', 'connected')).toThrow(ChannelInputError)
    expect(() => assertLifecycleTransition('connected', 'error')).toThrow(ChannelInputError)
    expect(() => assertLifecycleTransition('disconnected', 'disconnecting')).toThrow(ChannelInputError)
    expect(() => assertLifecycleTransition('disconnected', 'disconnected')).toThrow(ChannelInputError)
  })

  it('allows reconnecting an errored connection through configuring', () => {
    expect(() => assertLifecycleTransition('error', 'configuring')).not.toThrow()
    expect(() => assertLifecycleTransition('error', 'disconnecting')).not.toThrow()
  })
})

describe('disconnectChannelConnection', () => {
  it('moves a connected connection to disconnected, clears activity and health', async () => {
    const { client } = createFakeChannelClient()
    const seeded = seedConnection(client.store, {
      business_id: BUSINESS,
      channel: 'telegram',
      status: 'connected',
      connected_at: '2026-01-01T00:00:00.000Z',
      health_status: 'healthy',
    })

    const disconnected = await disconnectChannelConnection(client, client, BUSINESS, seeded.id, 'user-1')

    expect(disconnected.status).toBe('disconnected')
    expect(client.store.channelConnections[0].status).toBe('disconnected')
    expect(client.store.channelConnections[0].connected_at).toBeNull()
    expect(client.store.channelConnections[0].health_status).toBe('unknown')
    expect(client.store.channelConnections[0].last_health_check_at).toBeTruthy()
    const actions = client.store.auditLogs.map((log) => log.action)
    expect(actions).toContain('channel.connection_disconnecting')
    expect(actions).toContain('channel.connection_disconnected')
  })

  it('is idempotent for an already-disconnected connection', async () => {
    const { client } = createFakeChannelClient()
    const seeded = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp', status: 'disconnected' })

    const result = await disconnectChannelConnection(client, client, BUSINESS, seeded.id, 'user-1')

    expect(result.status).toBe('disconnected')
    expect(client.store.auditLogs).toHaveLength(0)
  })

  it('disconnects from the configuring and error states too', async () => {
    const { client } = createFakeChannelClient()
    const configuring = seedConnection(client.store, { business_id: BUSINESS, channel: 'telegram', status: 'configuring' })
    const errored = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp', status: 'error' })

    await disconnectChannelConnection(client, client, BUSINESS, configuring.id, null)
    await disconnectChannelConnection(client, client, BUSINESS, errored.id, null)

    expect(client.store.channelConnections[0].status).toBe('disconnected')
    expect(client.store.channelConnections[1].status).toBe('disconnected')
  })

  it('fails for a missing or foreign connection', async () => {
    const { client } = createFakeChannelClient()
    seedConnection(client.store, { business_id: 'other-bus', channel: 'telegram', status: 'connected' })

    await expect(disconnectChannelConnection(client, client, BUSINESS, 'missing', null)).rejects.toThrow(ChannelConnectionError)
    await expect(disconnectChannelConnection(client, client, 'other-bus', 'missing', null)).rejects.toThrow(ChannelConnectionError)
  })
})
