import { afterEach, describe, expect, it, vi } from 'vitest'

import { runConnectionHealthCheck } from '@/lib/channels/health'
import { disconnectChannelConnection } from '@/lib/channels/lifecycle'
import { registerWebhook, setConnectionSecrets, verifyConnection } from '@/lib/channels/provisioning'
import { createFakeSupabase, type FakeDatabase, type FakeRow } from '@/tests/helpers/fake-supabase-actions'

const INBOUND_SECRET = 'inbound-webhook-secret'
const BOT_TOKEN = '123456:TEST-BOT-TOKEN'

function buildVault() {
  const store = new Map<string, string>()
  return {
    store,
    handler: (name: string, args: Record<string, unknown>) => {
      if (name === 'create_secret') {
        store.set(args.name as string, args.secret as string)
        return { data: `sec-${args.name}`, error: null }
      }
      if (name === 'get_channel_secret') {
        return { data: store.get(`channel_connection:${args.p_connection_id}`) ?? null, error: null }
      }
      if (name === 'get_channel_outbound_secret') {
        return { data: store.get(`channel_connection_outbound:${args.p_connection_id}`) ?? null, error: null }
      }
      return { data: { ok: true }, error: null }
    },
  }
}

function seedDb(): FakeDatabase {
  return {
    channel_connections: [
      {
        id: 'conn-1',
        business_id: 'b-1',
        channel: 'telegram',
        display_name: 'Zuma Telegram',
        external_account_id: null,
        status: 'disconnected',
        enabled: true,
        config_metadata: {},
        webhook_secret_id: null,
        outbound_secret_id: null,
        last_error: null,
        last_error_at: null,
        connected_at: null,
      } as FakeRow,
    ],
    channel_identities: [],
    channel_messages: [],
    channel_outbound_messages: [],
    integration_audit_logs: [],
  } as unknown as FakeDatabase
}

function mockProviderResponse(status: number, body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (_input: unknown, _init?: unknown) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
    ),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('channel management flow (4.4F)', () => {
  it('walks a connection through verify -> healthy -> disconnect', async () => {
    const db = seedDb()
    const vault = buildVault()
    const admin = createFakeSupabase(db, vault.handler)
    const supabase = createFakeSupabase(db, vault.handler)

    await setConnectionSecrets(admin, 'b-1', 'conn-1', { inboundSecret: INBOUND_SECRET, outboundSecret: BOT_TOKEN }, 'user-1')

    mockProviderResponse(200, { ok: true, result: { id: 777, username: 'qotan_bot' } })
    const verified = await verifyConnection(supabase, admin, 'b-1', 'conn-1', {}, 'user-1')
    expect(verified.status).toBe('connected')
    expect(db.channel_connections[0].health_status).toBe('healthy')

    await registerWebhook(admin, 'b-1', 'conn-1', {}, 'user-1', 'https://qotan.example.com')

    // Model traffic: a connection with no webhook/outbound activity yet is
    // 'degraded' (wired but unproven); once it carries traffic it is 'healthy'.
    db.channel_connections[0].last_outbound_at = new Date().toISOString()

    mockProviderResponse(200, { ok: true, result: { id: 777, username: 'qotan_bot' } })
    const health = await runConnectionHealthCheck(supabase, admin, 'b-1', 'conn-1', 'user-1')
    expect(health.healthStatus).toBe('healthy')
    expect(db.channel_connections[0].last_health_check_at).toBeTruthy()

    const disconnected = await disconnectChannelConnection(supabase, admin, 'b-1', 'conn-1', 'user-1')
    expect(disconnected.status).toBe('disconnected')
    expect(db.channel_connections[0].status).toBe('disconnected')
    expect(db.channel_connections[0].connected_at).toBeNull()
    expect(db.channel_connections[0].health_status).toBe('unknown')

    const actions = db.integration_audit_logs.map((entry) => entry.action as string)
    expect(actions).toContain('channel.connection_configuring')
    expect(actions).toContain('channel.connection_connected')
    expect(actions).toContain('channel.connection_health_checked')
    expect(actions).toContain('channel.connection_disconnecting')
    expect(actions).toContain('channel.connection_disconnected')

    expect(JSON.stringify(db)).not.toContain(BOT_TOKEN)
    expect(JSON.stringify(db.integration_audit_logs)).not.toContain(INBOUND_SECRET)
  })

  it('a failed health check on a fresh connection fails closed to error', async () => {
    const db = seedDb()
    const vault = buildVault()
    const admin = createFakeSupabase(db, vault.handler)
    const supabase = createFakeSupabase(db, vault.handler)

    await setConnectionSecrets(admin, 'b-1', 'conn-1', { inboundSecret: INBOUND_SECRET, outboundSecret: BOT_TOKEN }, 'user-1')

    mockProviderResponse(401, { ok: false, error_code: 401, description: 'Unauthorized' })
    const health = await runConnectionHealthCheck(supabase, admin, 'b-1', 'conn-1', 'user-1')

    expect(health.healthStatus).toBe('error')
    expect(db.channel_connections[0].status).toBe('error')
    expect(db.channel_connections[0].health_status).toBe('error')
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.connection_health_check_failed')).toBe(true)
  })
})
