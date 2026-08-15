/**
 * Live-database integration tests for Phase 4.4A — Channel Architecture &
 * Identity Foundation.
 *
 * Requires a real Supabase project with supabase/migrations/009_channels.sql
 * applied (which itself depends on 003..008). Skipped unless the standard live
 * env vars are set, so the default `npm test` run stays green:
 *
 *   SUPABASE_TEST_URL / SUPABASE_TEST_ANON_KEY / SUPABASE_TEST_SERVICE_ROLE
 *
 * The suite provisions its own business + members + auth users through the
 * service role, then verifies the real RLS policies, DB-enforced idempotency,
 * the vault-backed secret RPC privileges, and a full service-role ingest round
 * trip through lib/channels.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createChannelConnection, deleteChannelConnection, listChannelConnections } from '@/lib/channels/connection'
import { getChannelSecret, writeChannelSecret } from '@/lib/channels/secrets'
import { ingestInboundMessage } from '@/lib/channels/ingest'
import type { InboundMessage } from '@/lib/channels/types'

const TEST_URL = process.env.SUPABASE_TEST_URL
const TEST_ANON_KEY = process.env.SUPABASE_TEST_ANON_KEY
const TEST_SERVICE_ROLE = process.env.SUPABASE_TEST_SERVICE_ROLE

const run = Boolean(TEST_URL && TEST_ANON_KEY && TEST_SERVICE_ROLE)

const suffix = () => `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`

let admin: SupabaseClient
let ownerClient: SupabaseClient
let staffClient: SupabaseClient

let businessId: string
let ownerId: string
let staffId: string

function setupClient(key: string) {
  return createClient(TEST_URL!, key, { auth: { persistSession: false } })
}

function inboundMessage(overrides: Partial<InboundMessage> = {}): InboundMessage {
  return {
    channel: 'whatsapp',
    externalMessageId: `wamid.${suffix()}`,
    externalConversationId: '15551234567',
    senderId: '15551234567',
    senderName: 'Live Test Sender',
    messageType: 'text',
    text: 'Do you have this in stock?',
    timestamp: new Date().toISOString(),
    direction: 'inbound',
    metadata: { locale: 'en' },
    ...overrides,
  }
}

describe.skipIf(!run)('live database — channel architecture (Phase 4.4A)', () => {
  beforeAll(async () => {
    admin = setupClient(TEST_SERVICE_ROLE!)
    const stamp = suffix()

    async function provisionUser(email: string) {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password: 'supersecret1',
        email_confirm: true,
      })
      if (error || !data.user) throw new Error(`Failed to create user ${email}: ${error?.message}`)
      const { error: profileError } = await admin
        .from('profiles')
        .insert({ id: data.user.id, email: data.user.email, full_name: 'Channel Integration', status: 'active' })
      if (profileError) throw new Error(`Failed to create profile: ${profileError.message}`)
      return data.user
    }

    const owner = await provisionUser(`qotan-ch-owner-${stamp}@test.qotan.app`)
    const staff = await provisionUser(`qotan-ch-staff-${stamp}@test.qotan.app`)
    ownerId = owner.id
    staffId = staff.id

    const { data: biz, error: bizError } = await admin
      .from('businesses')
      .insert({
        name: `Channel Test ${stamp}`,
        slug: `qotan-ch-${stamp}`,
        description: 'channel integration',
        owner_id: ownerId,
        status: 'active',
      })
      .select('id')
      .single()
    if (bizError || !biz) throw new Error(`Failed to provision business: ${bizError?.message}`)
    businessId = biz.id as string

    await admin.from('business_members').insert({ business_id: businessId, user_id: ownerId, role: 'owner' })
    await admin.from('business_members').insert({ business_id: businessId, user_id: staffId, role: 'staff' })

    const sessionSource = setupClient(TEST_ANON_KEY!)
    const { data: ownerSession } = await sessionSource.auth.signInWithPassword({
      email: owner.email!,
      password: 'supersecret1',
    })
    const { data: staffSession } = await sessionSource.auth.signInWithPassword({
      email: staff.email!,
      password: 'supersecret1',
    })
    if (!ownerSession?.session || !staffSession?.session) throw new Error('Failed to sign in test users')

    ownerClient = setupClient(TEST_ANON_KEY!)
    staffClient = setupClient(TEST_ANON_KEY!)
    await ownerClient.auth.setSession(ownerSession.session)
    await staffClient.auth.setSession(staffSession.session)
  })

  afterAll(async () => {
    if (!admin) return
    if (businessId) await admin.from('businesses').delete().eq('id', businessId)
    if (ownerId) await admin.auth.admin.deleteUser(ownerId)
    if (staffId) await admin.auth.admin.deleteUser(staffId)
  })

  it('lets an owner create a channel connection and a staff member cannot', async () => {
    const connection = await createChannelConnection(ownerClient, admin, businessId, { channel: 'whatsapp', displayName: 'Sales' }, ownerId)
    expect(connection.channel).toBe('whatsapp')
    expect(connection.status).toBe('disconnected')

    await expect(
      createChannelConnection(staffClient, admin, businessId, { channel: 'telegram', displayName: 'Nope' }, staffId),
    ).rejects.toThrow()

    const { error: staffError } = await staffClient.from('channel_connections').insert({
      business_id: businessId,
      channel: 'telegram',
      display_name: 'Nope',
      status: 'disconnected',
      enabled: true,
      config_metadata: {},
    })
    expect(staffError).not.toBeNull()
  })

  it('enforces the unique (business_id, channel) at the database level', async () => {
    const { error } = await admin.from('channel_connections').insert({
      business_id: businessId,
      channel: 'whatsapp',
      display_name: 'Duplicate',
      status: 'disconnected',
      enabled: true,
      config_metadata: {},
    })
    expect((error as { code?: string } | null)?.code).toBe('23505')
  })

  it('lists connections for owners and staff alike (member select)', async () => {
    const forOwner = await listChannelConnections(ownerClient, businessId)
    const forStaff = await listChannelConnections(staffClient, businessId)
    expect(forOwner.some((row) => row.channel === 'whatsapp')).toBe(true)
    expect(forStaff.some((row) => row.channel === 'whatsapp')).toBe(true)
  })

  it('ingests a message end to end through the service role', async () => {
    const result = await ingestInboundMessage(admin, { businessId, message: inboundMessage() })
    expect(result.status).toBe('accepted')

    const { data: rows } = await admin.from('channel_messages').select('status, channel_connection_id').eq('business_id', businessId)
    expect(rows?.some((row) => row.status === 'processed')).toBe(true)

    const { data: conversations } = await admin.from('ai_conversations').select('external_id, channel').eq('business_id', businessId)
    expect(conversations?.some((row) => row.channel === 'whatsapp' && String(row.external_id).startsWith('channel_identity:'))).toBe(true)
  })

  it('dedupes repeated deliveries of the same external message id', async () => {
    const message = inboundMessage()
    const first = await ingestInboundMessage(admin, { businessId, message })
    const second = await ingestInboundMessage(admin, { businessId, message })

    expect(first.status).toBe('accepted')
    expect(second.status).toBe('duplicate')
  })

  it('enforces the message dedupe partial unique index at the database level', async () => {
    const message = inboundMessage()
    await ingestInboundMessage(admin, { businessId, message })

    const { data: connectionRows } = await admin.from('channel_connections').select('id').eq('business_id', businessId).eq('channel', 'whatsapp')
    const connectionId = connectionRows?.[0]?.id as string

    const { error } = await admin.from('channel_messages').insert({
      business_id: businessId,
      channel: 'whatsapp',
      channel_connection_id: connectionId,
      external_message_id: message.externalMessageId,
      direction: 'inbound',
      message_type: 'text',
      text: 'duplicate',
      status: 'received',
    })
    expect((error as { code?: string } | null)?.code).toBe('23505')
  })

  it('resolves an existing customer by phone without auto-creating one', async () => {
    const { data: customer } = await admin
      .from('customers')
      .insert({ business_id: businessId, name: 'Known Phone', phone: '2348012345678', status: 'active' })
      .select('id')
      .single()

    const result = await ingestInboundMessage(admin, {
      businessId,
      message: inboundMessage({ senderId: '+2348012345678', externalConversationId: '+2348012345678' }),
    })

    expect(result.status).toBe('accepted')
    if (result.status === 'accepted') {
      expect(result.resolution).toBe('resolved')
      expect(result.customerId).toBe(customer?.id)
    }

    const { data: customers } = await admin.from('customers').select('id').eq('business_id', businessId).eq('phone', '2348012345678')
    expect(customers).toHaveLength(1)
  })

  it('writes secrets to vault and reads them back only with the service role', async () => {
    const { data: connectionRows } = await admin.from('channel_connections').select('id').eq('business_id', businessId).eq('channel', 'whatsapp')
    const connectionId = connectionRows?.[0]?.id as string

    const secretId = await writeChannelSecret(admin, connectionId, `whsec_${suffix()}`)
    expect(secretId).toBeTruthy()

    await admin.from('channel_connections').update({ webhook_secret_id: secretId }).eq('id', connectionId)

    expect(await getChannelSecret(admin, connectionId)).toMatch(/^whsec_/)

    const { error: anonError } = await ownerClient.rpc('get_channel_secret', { p_connection_id: connectionId })
    const { error: staffError } = await staffClient.rpc('get_channel_secret', { p_connection_id: connectionId })
    expect(anonError).not.toBeNull()
    expect(staffError).not.toBeNull()
  })

  it('allows an owner to delete a connection and blocks a staff member', async () => {
    const { data: connectionRows } = await admin.from('channel_connections').select('id').eq('business_id', businessId).eq('channel', 'whatsapp')
    const connectionId = connectionRows?.[0]?.id as string

    await expect(deleteChannelConnection(staffClient, admin, businessId, connectionId, staffId)).rejects.toThrow()

    await deleteChannelConnection(ownerClient, admin, businessId, connectionId, ownerId)

    const remaining = await listChannelConnections(ownerClient, businessId)
    expect(remaining.some((row) => row.id === connectionId)).toBe(false)
  })
})
