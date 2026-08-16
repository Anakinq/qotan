import { afterEach, describe, expect, it, vi } from 'vitest'

import { runConnectionHealthCheck } from '@/lib/channels/health'
import { bindChannelOutboundSecret, writeChannelOutboundSecret } from '@/lib/channels/secrets'
import { createFakeChannelClient, seedConnection } from '@/tests/helpers/fake-supabase-channels'

const BUSINESS = 'bus-1'
const BOT_TOKEN = '123456:TEST-BOT-TOKEN'

function mockProviderResponse(status: number, body: unknown) {
  const fn = vi.fn(
    async (_input: unknown, _init?: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  )
  vi.stubGlobal('fetch', fn)
  return fn
}

async function seedConnectedWithCredential(status = 'connected') {
  const { client } = createFakeChannelClient()
  const seeded = seedConnection(client.store, {
    business_id: BUSINESS,
    channel: 'telegram',
    status,
    health_status: 'unknown',
    last_outbound_at: new Date().toISOString(),
  })
  const secretId = await writeChannelOutboundSecret(client, seeded.id, BOT_TOKEN)
  await bindChannelOutboundSecret(client, seeded.id, secretId)
  return { client, seeded }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('runConnectionHealthCheck', () => {
  it('reports healthy for a connected connection with recent traffic', async () => {
    const { client, seeded } = await seedConnectedWithCredential('connected')
    const fetchFn = mockProviderResponse(200, { ok: true, result: { id: 777, username: 'qotan_bot' } })

    const result = await runConnectionHealthCheck(client, client, BUSINESS, seeded.id, 'user-1')

    expect(result.healthStatus).toBe('healthy')
    expect(client.store.channelConnections[0].health_status).toBe('healthy')
    expect(client.store.channelConnections[0].last_health_check_at).toBeTruthy()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(fetchFn.mock.calls[0][0]).toBe(`https://api.telegram.org/bot${BOT_TOKEN}/getMe`)
    expect(client.store.auditLogs.some((log) => log.action === 'channel.connection_health_checked')).toBe(true)
    expect(JSON.stringify(client.store.auditLogs)).not.toContain(BOT_TOKEN)
  })

  it('reports degraded for a connected connection with no traffic in the stale window', async () => {
    const { client } = createFakeChannelClient()
    const seeded = seedConnection(client.store, {
      business_id: BUSINESS,
      channel: 'telegram',
      status: 'connected',
      health_status: 'unknown',
      last_webhook_at: null,
      last_outbound_at: null,
    })
    const secretId = await writeChannelOutboundSecret(client, seeded.id, BOT_TOKEN)
    await bindChannelOutboundSecret(client, seeded.id, secretId)
    mockProviderResponse(200, { ok: true, result: { id: 777, username: 'qotan_bot' } })

    const result = await runConnectionHealthCheck(client, client, BUSINESS, seeded.id, null)

    expect(result.healthStatus).toBe('degraded')
    expect(client.store.channelConnections[0].health_status).toBe('degraded')
  })

  it('walks a disconnected connection through configuring to connected on success', async () => {
    const { client, seeded } = await seedConnectedWithCredential('disconnected')
    mockProviderResponse(200, { ok: true, result: { id: 777, username: 'qotan_bot' } })

    const result = await runConnectionHealthCheck(client, client, BUSINESS, seeded.id, 'user-1')

    expect(result.healthStatus).toBe('healthy')
    expect(client.store.channelConnections[0].status).toBe('connected')
    expect(client.store.channelConnections[0].connected_at).toBeTruthy()
    const actions = client.store.auditLogs.map((log) => log.action)
    expect(actions).toContain('channel.connection_configuring')
    expect(actions).toContain('channel.connection_connected')
    expect(actions).toContain('channel.connection_health_checked')
  })

  it('reports explicit unknown when no outbound credential is stored', async () => {
    const { client } = createFakeChannelClient()
    const seeded = seedConnection(client.store, { business_id: BUSINESS, channel: 'telegram', status: 'disconnected' })

    const result = await runConnectionHealthCheck(client, client, BUSINESS, seeded.id, 'user-1')

    expect(result.healthStatus).toBe('unknown')
    expect(result.reason).toBe('no_credential')
    expect(client.store.channelConnections[0].status).toBe('disconnected')
    expect(client.store.channelConnections[0].health_status).toBe('unknown')
    expect(client.store.channelConnections[0].last_health_check_at).toBeTruthy()
  })

  it('reports explicit unknown for channels with no probe and never calls the provider', async () => {
    const { client } = createFakeChannelClient()
    const seeded = seedConnection(client.store, { business_id: BUSINESS, channel: 'email', status: 'disconnected' })

    const result = await runConnectionHealthCheck(client, client, BUSINESS, seeded.id, null)

    expect(result.healthStatus).toBe('unknown')
    expect(result.reason).toBe('unsupported_channel')
    expect(client.store.channelConnections[0].health_status).toBe('unknown')
  })

  it('fails closed to error status when a probe fails on a non-connected connection', async () => {
    const { client, seeded } = await seedConnectedWithCredential('disconnected')
    mockProviderResponse(401, { ok: false, error_code: 401, description: 'Unauthorized' })

    const result = await runConnectionHealthCheck(client, client, BUSINESS, seeded.id, 'user-1')

    expect(result.healthStatus).toBe('error')
    expect(result.reason).toBe('provider_rejected')
    expect(client.store.channelConnections[0].status).toBe('error')
    expect(client.store.channelConnections[0].health_status).toBe('error')
    expect(client.store.channelConnections[0].last_error).toBeTruthy()
    expect(client.store.auditLogs.some((log) => log.action === 'channel.connection_health_check_failed')).toBe(true)
  })

  it('keeps a connected connection live but marks health error on probe failure', async () => {
    const { client, seeded } = await seedConnectedWithCredential('connected')
    mockProviderResponse(500, { ok: false })

    const result = await runConnectionHealthCheck(client, client, BUSINESS, seeded.id, 'user-1')

    expect(result.healthStatus).toBe('error')
    expect(client.store.channelConnections[0].status).toBe('connected')
    expect(client.store.channelConnections[0].health_status).toBe('error')
  })

  it('never surfaces the credential in any health path', async () => {
    const { client, seeded } = await seedConnectedWithCredential('connected')
    mockProviderResponse(500, { ok: false })

    await runConnectionHealthCheck(client, client, BUSINESS, seeded.id, 'user-1')

    expect(JSON.stringify(client.store)).not.toContain(BOT_TOKEN)
    const auditRows = JSON.stringify(client.store.auditLogs)
    expect(auditRows).not.toContain(BOT_TOKEN)
  })
})
