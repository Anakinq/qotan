import { afterEach, describe, expect, it, vi } from 'vitest'

import { setConnectionSecrets, registerWebhook, verifyConnection } from '@/lib/channels/provisioning'
import { ChannelProvisioningError } from '@/lib/channels/errors'
import type { ChannelType } from '@/lib/channels/types'
import { createFakeSupabase, type FakeDatabase, type FakeRow } from '@/tests/helpers/fake-supabase-actions'

const INBOUND_SECRET = 'inbound-webhook-secret'
const BOT_TOKEN = '123456:TEST-BOT-TOKEN'
const ACCESS_TOKEN = 'EAA-TestAccessToken'

/** Vault emulation: secret name → value. create_secret stores, the get_* RPCs read. */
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
      if (name === 'get_channel_meta_app_secret') {
        return { data: store.get(`channel_connection_meta_app:${args.p_connection_id}`) ?? null, error: null }
      }
      if (name === 'get_channel_outbound_secret') {
        return { data: store.get(`channel_connection_outbound:${args.p_connection_id}`) ?? null, error: null }
      }
      if (name === 'is_business_open') {
        return { data: { ok: true, open: true }, error: null }
      }
      return { data: { ok: true }, error: null }
    },
  }
}

function seedDb(channel: ChannelType): FakeDatabase {
  return {
    channel_connections: [
      {
        id: 'conn-1',
        business_id: 'b-1',
        channel,
        display_name: `Zuma ${channel}`,
        external_account_id: null,
        status: 'disconnected',
        enabled: true,
        config_metadata: {},
        webhook_secret_id: null,
        meta_app_secret_id: null,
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
  const fn = vi.fn(
    async (_input: unknown, _init?: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  )
  vi.stubGlobal('fetch', fn)
  return fn
}

function jsonBodyOf(call: unknown[]): unknown {
  const [, init] = call as [string, { body?: string }]
  return JSON.parse(init.body ?? '{}')
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('channel provisioning (4.4E)', () => {
  it('stores inbound + outbound secrets in Vault and binds them to the connection', async () => {
    const db = seedDb('telegram')
    const vault = buildVault()
    const admin = createFakeSupabase(db, vault.handler)
    const supabase = createFakeSupabase(db, vault.handler)

    const result = await setConnectionSecrets(admin, 'b-1', 'conn-1', {
      inboundSecret: INBOUND_SECRET,
      outboundSecret: BOT_TOKEN,
    }, 'user-1')

    expect(result).toEqual({ inboundConfigured: true, outboundConfigured: true })
    expect(db.channel_connections[0].webhook_secret_id).toBeTruthy()
    expect(db.channel_connections[0].outbound_secret_id).toBeTruthy()
    expect(vault.store.get('channel_connection:conn-1')).toBe(INBOUND_SECRET)
    expect(vault.store.get('channel_connection_outbound:conn-1')).toBe(BOT_TOKEN)
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.secret_set')).toBe(true)
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.outbound_secret_set')).toBe(true)
    // Secrets never leak into audit rows.
    expect(JSON.stringify(db.integration_audit_logs)).not.toContain(INBOUND_SECRET)
    expect(JSON.stringify(db.integration_audit_logs)).not.toContain(BOT_TOKEN)
    // Sanity: the fake supabase client is used as both member + admin contexts.
    expect(supabase).toBeTruthy()
  })

  it('stores the WhatsApp verify token and Meta App Secret in separate Vault references', async () => {
    const db = seedDb('whatsapp')
    const vault = buildVault()
    const admin = createFakeSupabase(db, vault.handler)

    const result = await setConnectionSecrets(admin, 'b-1', 'conn-1', {
      inboundSecret: 'whatsapp-verify-token',
      metaAppSecret: 'whatsapp-meta-app-secret',
    }, 'user-1')

    expect(result).toEqual({ inboundConfigured: true, metaAppSecretConfigured: true, outboundConfigured: false })
    expect(db.channel_connections[0].webhook_secret_id).not.toBe(db.channel_connections[0].meta_app_secret_id)
    expect(vault.store.get('channel_connection:conn-1')).toBe('whatsapp-verify-token')
    expect(vault.store.get('channel_connection_meta_app:conn-1')).toBe('whatsapp-meta-app-secret')
    expect(JSON.stringify(db.integration_audit_logs)).not.toContain('whatsapp-verify-token')
    expect(JSON.stringify(db.integration_audit_logs)).not.toContain('whatsapp-meta-app-secret')
  })

  it('verifying a Telegram connection probes getMe, matches the account and flips to connected', async () => {
    const db = seedDb('telegram')
    const vault = buildVault()
    const handler = vault.handler
    const admin = createFakeSupabase(db, handler)
    const supabase = createFakeSupabase(db, handler)
    await setConnectionSecrets(admin, 'b-1', 'conn-1', { inboundSecret: INBOUND_SECRET, outboundSecret: BOT_TOKEN }, 'user-1')

    const fetchFn = mockProviderResponse(200, { ok: true, result: { id: 777, username: 'qotan_bot', first_name: 'Qotan' } })

    const result = await verifyConnection(supabase, admin, 'b-1', 'conn-1', {}, 'user-1')

    expect(result.status).toBe('connected')
    expect(result.verification.verifiedAccountId).toBe('777')
    expect(result.verification.label).toBe('qotan_bot')
    expect(db.channel_connections[0].status).toBe('connected')
    expect(db.channel_connections[0].connected_at).toBeTruthy()
    expect(db.channel_connections[0].last_error).toBeNull()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(fetchFn.mock.calls[0][0]).toBe(`https://api.telegram.org/bot${BOT_TOKEN}/getMe`)
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.connection_verified')).toBe(true)
    expect(JSON.stringify(db.integration_audit_logs)).not.toContain(BOT_TOKEN)
  })

  it('verification fails closed on an account mismatch and records the error state', async () => {
    const db = seedDb('telegram')
    const vault = buildVault()
    const admin = createFakeSupabase(db, vault.handler)
    const supabase = createFakeSupabase(db, vault.handler)
    await setConnectionSecrets(admin, 'b-1', 'conn-1', { inboundSecret: INBOUND_SECRET, outboundSecret: BOT_TOKEN }, 'user-1')

    mockProviderResponse(200, { ok: true, result: { id: 777, username: 'qotan_bot' } })

    const promise = verifyConnection(supabase, admin, 'b-1', 'conn-1', { externalAccountId: '888' }, 'user-1')
    await expect(promise).rejects.toMatchObject({ code: 'CHANNEL_VERIFY_MISMATCH' })

    expect(db.channel_connections[0].status).toBe('error')
    expect(db.channel_connections[0].last_error).toBeTruthy()
    expect(db.channel_connections[0].last_error_at).toBeTruthy()
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.connection_verify_failed')).toBe(true)
  })

  it('verification fails closed on a provider rejection (bad token)', async () => {
    const db = seedDb('telegram')
    const vault = buildVault()
    const admin = createFakeSupabase(db, vault.handler)
    const supabase = createFakeSupabase(db, vault.handler)
    await setConnectionSecrets(admin, 'b-1', 'conn-1', { inboundSecret: INBOUND_SECRET, outboundSecret: BOT_TOKEN }, 'user-1')

    mockProviderResponse(401, { ok: false, error_code: 401, description: 'Unauthorized' })

    const promise = verifyConnection(supabase, admin, 'b-1', 'conn-1', {}, 'user-1')
    await expect(promise).rejects.toMatchObject({ code: 'CHANNEL_VERIFY_AUTH' })
    expect(db.channel_connections[0].status).toBe('error')
  })

  it('verification is impossible without a stored outbound credential', async () => {
    const db = seedDb('telegram')
    const vault = buildVault()
    const admin = createFakeSupabase(db, vault.handler)
    const supabase = createFakeSupabase(db, vault.handler)

    const promise = verifyConnection(supabase, admin, 'b-1', 'conn-1', {}, 'user-1')
    await expect(promise).rejects.toMatchObject({ code: 'CHANNEL_VERIFY_CREDENTIAL_MISSING' })
    expect(db.channel_connections[0].status).toBe('disconnected')
    expect(db.channel_connections[0].last_error).toBeNull()
  })

  it('verifies a Meta channel against the Graph account endpoint and matches the account id', async () => {
    const db = seedDb('whatsapp')
    const vault = buildVault()
    const admin = createFakeSupabase(db, vault.handler)
    const supabase = createFakeSupabase(db, vault.handler)
    await setConnectionSecrets(admin, 'b-1', 'conn-1', { inboundSecret: INBOUND_SECRET, outboundSecret: ACCESS_TOKEN }, 'user-1')

    const fetchFn = mockProviderResponse(200, { id: 'PHONE_ID_1', name: 'Zuma WhatsApp', display_phone_number: '+2348012345678' })

    const result = await verifyConnection(supabase, admin, 'b-1', 'conn-1', { externalAccountId: 'PHONE_ID_1' }, 'user-1')

    expect(result.status).toBe('connected')
    expect(result.verification.verifiedAccountId).toBe('PHONE_ID_1')
    expect(db.channel_connections[0].status).toBe('connected')
    expect(db.channel_connections[0].external_account_id).toBe('PHONE_ID_1')
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toContain('https://graph.facebook.com/v21.0/PHONE_ID_1?')
    expect((init as { headers: Record<string, string> }).headers.Authorization).toBe(`Bearer ${ACCESS_TOKEN}`)
  })

  it('Meta verification requires an account id and rejects a mismatched one', async () => {
    const db = seedDb('whatsapp')
    const vault = buildVault()
    const admin = createFakeSupabase(db, vault.handler)
    const supabase = createFakeSupabase(db, vault.handler)
    await setConnectionSecrets(admin, 'b-1', 'conn-1', { inboundSecret: INBOUND_SECRET, outboundSecret: ACCESS_TOKEN }, 'user-1')

    await expect(verifyConnection(supabase, admin, 'b-1', 'conn-1', {}, 'user-1')).rejects.toMatchObject({
      code: 'CHANNEL_VERIFY_ACCOUNT_REQUIRED',
    })

    mockProviderResponse(200, { id: 'PHONE_ID_1', name: 'Zuma' })
    await expect(
      verifyConnection(supabase, admin, 'b-1', 'conn-1', { externalAccountId: 'PHONE_ID_2' }, 'user-1'),
    ).rejects.toMatchObject({ code: 'CHANNEL_VERIFY_MISMATCH' })
    expect(db.channel_connections[0].status).toBe('error')
  })

  it('registers a Telegram webhook with the inbound secret as secret_token', async () => {
    const db = seedDb('telegram')
    const vault = buildVault()
    const admin = createFakeSupabase(db, vault.handler)
    await setConnectionSecrets(admin, 'b-1', 'conn-1', { inboundSecret: INBOUND_SECRET, outboundSecret: BOT_TOKEN }, 'user-1')

    const fetchFn = mockProviderResponse(200, { ok: true, result: true })

    const result = await registerWebhook(admin, 'b-1', 'conn-1', {}, 'user-1', 'https://qotan.example.com')

    expect(result.registered).toBe(true)
    expect(result.webhookUrl).toBe('https://qotan.example.com/api/webhooks/telegram?businessId=b-1')
    expect(result.secretConfigured).toBe(true)
    expect(fetchFn).toHaveBeenCalledTimes(1)
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe(`https://api.telegram.org/bot${BOT_TOKEN}/setWebhook`)
    expect(jsonBodyOf(fetchFn.mock.calls[0])).toEqual({
      url: 'https://qotan.example.com/api/webhooks/telegram?businessId=b-1',
      allowed_updates: ['message'],
      drop_pending_updates: true,
      secret_token: INBOUND_SECRET,
    })
    expect(init).toMatchObject({ method: 'POST' })
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.webhook_registered')).toBe(true)
  })

  it('reports Meta webhook configuration instead of calling an unsupported provider API', async () => {
    const db = seedDb('instagram')
    const vault = buildVault()
    const admin = createFakeSupabase(db, vault.handler)
    await setConnectionSecrets(admin, 'b-1', 'conn-1', { inboundSecret: INBOUND_SECRET, outboundSecret: ACCESS_TOKEN }, 'user-1')

    const result = await registerWebhook(admin, 'b-1', 'conn-1', {}, 'user-1', 'https://qotan.example.com')

    expect(result.registered).toBe(false)
    expect(result.webhookUrl).toBe('https://qotan.example.com/api/webhooks/instagram?businessId=b-1')
    expect(result.details).toContain('Meta developer dashboard')
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.webhook_registered')).toBe(true)
  })

  it('webhook registration fails closed when Telegram rejects it', async () => {
    const db = seedDb('telegram')
    const vault = buildVault()
    const admin = createFakeSupabase(db, vault.handler)
    await setConnectionSecrets(admin, 'b-1', 'conn-1', { inboundSecret: INBOUND_SECRET, outboundSecret: BOT_TOKEN }, 'user-1')

    mockProviderResponse(400, { ok: false, error_code: 400, description: 'wrong url' })

    await expect(registerWebhook(admin, 'b-1', 'conn-1', {}, 'user-1', 'https://qotan.example.com')).rejects.toMatchObject({
      code: 'CHANNEL_WEBHOOK_REGISTER_FAILED',
    })
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.webhook_register_failed')).toBe(true)
  })

  it('rejects provisioning for a connection that belongs to another business', async () => {
    const db = seedDb('telegram')
    const vault = buildVault()
    const admin = createFakeSupabase(db, vault.handler)

    await expect(
      setConnectionSecrets(admin, 'b-other', 'conn-1', { inboundSecret: INBOUND_SECRET }, 'user-1'),
    ).rejects.toMatchObject({ code: 'CHANNEL_CONNECTION_NOT_FOUND' })
  })

  it('never surfaces a provider credential in any error path', async () => {
    const db = seedDb('telegram')
    const vault = buildVault()
    const admin = createFakeSupabase(db, vault.handler)
    const supabase = createFakeSupabase(db, vault.handler)
    await setConnectionSecrets(admin, 'b-1', 'conn-1', { inboundSecret: INBOUND_SECRET, outboundSecret: BOT_TOKEN }, 'user-1')

    mockProviderResponse(500, { ok: false })
    try {
      await verifyConnection(supabase, admin, 'b-1', 'conn-1', {}, 'user-1')
    } catch (error) {
      const e = error as ChannelProvisioningError
      expect(e.message).not.toContain(BOT_TOKEN)
    }
    expect(JSON.stringify(db)).not.toContain(BOT_TOKEN)
    expect(db.channel_connections[0].last_error).not.toContain(BOT_TOKEN)
  })
})
