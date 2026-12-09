import { afterEach, describe, expect, it, vi } from 'vitest'

import { getChannelConversation, listChannelConversations, markConversationRead, sendOperatorChannelMessage } from '@/lib/channels/inbox'
import { enqueueChannelOutbound } from '@/lib/channels/outbound/queue'
import { processChannelOutboundById } from '@/lib/channels/outbound/bridge'
import { registerConcreteChannelAdapters } from '@/lib/channels/providers'
import { setConnectionSecrets } from '@/lib/channels/provisioning'
import { ChannelConversationError, ChannelDisabledError } from '@/lib/channels/errors'
import { createFakeSupabase, type FakeDatabase, type FakeRow } from '@/tests/helpers/fake-supabase-actions'

registerConcreteChannelAdapters()

const BOT_TOKEN = '123456:TEST-BOT-TOKEN'
const CLIENT_MESSAGE_ID = '00000000-0000-4000-8000-000000000001'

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
    businesses: [
      { id: 'b-1', deleted_at: null },
      { id: 'b-2', deleted_at: null },
    ],
    channel_connections: [
      {
        id: 'conn-1',
        business_id: 'b-1',
        channel: 'telegram',
        display_name: 'Zuma Telegram',
        external_account_id: null,
        status: 'connected',
        enabled: true,
        inbound_enabled: true,
        outbound_enabled: true,
        config_metadata: {},
        health_status: 'healthy',
        connected_at: '2026-08-01T08:00:00.000Z',
        last_health_check_at: null,
        last_error: null,
      } as FakeRow,
    ],
    channel_identities: [
      {
        id: 'id-1',
        business_id: 'b-1',
        channel_connection_id: 'conn-1',
        channel: 'telegram',
        external_user_id: '101',
        external_username: 'ada_tg',
        display_name: 'Ada',
        customer_id: null,
      } as FakeRow,
      {
        id: 'id-x',
        business_id: 'b-2',
        channel_connection_id: 'conn-x',
        channel: 'telegram',
        external_user_id: '301',
        external_username: 'other',
        display_name: 'Other Biz',
        customer_id: null,
      } as FakeRow,
    ],
    ai_conversations: [
      {
        id: 'conv-1',
        business_id: 'b-1',
        channel: 'telegram',
        external_id: 'channel_identity:id-1',
        status: 'open',
        title: null,
        read_at: null,
        created_at: '2026-08-01T09:00:00.000Z',
        updated_at: '2026-08-01T09:00:00.000Z',
      } as FakeRow,
      {
        id: 'conv-x',
        business_id: 'b-2',
        channel: 'telegram',
        external_id: 'channel_identity:id-x',
        status: 'open',
        title: null,
        read_at: null,
        created_at: '2026-08-01T06:00:00.000Z',
        updated_at: '2026-08-01T06:00:00.000Z',
      } as FakeRow,
    ],
    ai_messages: [
      {
        id: 'am-1',
        business_id: 'b-1',
        conversation_id: 'conv-1',
        role: 'assistant',
        content: 'Hi from the assistant',
      } as FakeRow,
    ],
    channel_messages: [
      {
        id: 'cm-1',
        business_id: 'b-1',
        conversation_id: 'conv-1',
        channel_identity_id: 'id-1',
        channel: 'telegram',
        direction: 'inbound',
        message_type: 'text',
        text: 'Order status?',
        created_at: '2026-08-01T09:00:00.000Z',
      } as FakeRow,
      {
        id: 'cm-x',
        business_id: 'b-2',
        conversation_id: 'conv-x',
        channel_identity_id: 'id-x',
        channel: 'telegram',
        direction: 'inbound',
        message_type: 'text',
        text: 'other business',
        created_at: '2026-08-01T06:00:00.000Z',
      } as FakeRow,
    ],
    channel_outbound_messages: [],
    customers: [],
    integration_audit_logs: [],
  } as unknown as FakeDatabase
}

function mockTelegramResponse(status: number, body: unknown) {
  const fn = vi.fn(
    async (_input: unknown, _init?: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  )
  vi.stubGlobal('fetch', fn)
  return fn
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function auditActions(db: FakeDatabase): string[] {
  return db.integration_audit_logs.map((entry) => entry.action as string)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('channel inbox flow (4.4G)', () => {
  it('operator messages reuse the shared outbound pipeline and deliver exactly once', async () => {
    const db = seedDb()
    const vault = buildVault()
    const supabase = createFakeSupabase(db, vault.handler)
    await setConnectionSecrets(supabase, 'b-1', 'conn-1', { outboundSecret: BOT_TOKEN }, 'user-1')
    const fetchFn = mockTelegramResponse(200, { ok: true, result: { message_id: 42 } })

    const result = await sendOperatorChannelMessage(supabase, supabase, 'b-1', 'conv-1', {
      text: 'We got your message',
      clientMessageId: CLIENT_MESSAGE_ID,
    }, 'user-1')

    expect(result.status).toBe('queued')
    await flush()

    const row = db.channel_outbound_messages.find((entry) => entry.client_message_id === CLIENT_MESSAGE_ID)!
    expect(row.status).toBe('sent')
    expect(row.external_message_id).toBe('42')
    expect(row.source).toBe('operator')
    expect(fetchFn).toHaveBeenCalledTimes(1)

    const actions = auditActions(db)
    expect(actions).toContain('channel.outbound_queued')
    expect(actions).toContain('channel.outbound_sent')

    const detail = await getChannelConversation(supabase, 'b-1', 'conv-1')
    const delivered = detail!.messages.find((message) => message.direction === 'outbound')!
    expect(delivered.source).toBe('operator')
    expect(delivered.deliveryStatus).toBe('sent')

    expect(JSON.stringify(db)).not.toContain(BOT_TOKEN)
  })

  it('delivery failure surfaces as failed with safe error text — never a fabricated delivered state', async () => {
    const db = seedDb()
    const vault = buildVault()
    const supabase = createFakeSupabase(db, vault.handler)
    await setConnectionSecrets(supabase, 'b-1', 'conn-1', { outboundSecret: BOT_TOKEN }, 'user-1')
    mockTelegramResponse(400, { ok: false, error_code: 400, description: 'Bad Request: chat not found' })

    await sendOperatorChannelMessage(supabase, supabase, 'b-1', 'conv-1', {
      text: 'Will this go through?',
      clientMessageId: CLIENT_MESSAGE_ID,
    }, 'user-1')
    await flush()

    const row = db.channel_outbound_messages.find((entry) => entry.client_message_id === CLIENT_MESSAGE_ID)!
    expect(row.status).toBe('failed')
    expect(row.last_error.code).toBe('OUTBOUND_INVALID_RECIPIENT')
    expect(row.last_error.retryable).toBe(false)
    expect(auditActions(db)).toContain('channel.outbound_failed')

    const detail = await getChannelConversation(supabase, 'b-1', 'conv-1')
    const failed = detail!.messages.find((message) => message.direction === 'outbound')!
    expect(failed.deliveryStatus).toBe('failed')
    expect(failed.deliveryError).toBe('Telegram rejected the recipient chat.')
    expect(['pending', 'sent', 'failed']).toContain(failed.deliveryStatus)

    expect(JSON.stringify(db)).not.toContain(BOT_TOKEN)
  })

  it('merges inbound, assistant and operator messages into one thread, and read/unread is audited', async () => {
    const db = seedDb()
    const vault = buildVault()
    const supabase = createFakeSupabase(db, vault.handler)
    await setConnectionSecrets(supabase, 'b-1', 'conn-1', { outboundSecret: BOT_TOKEN }, 'user-1')
    mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })

    const assistant = await enqueueChannelOutbound(supabase, {
      businessId: 'b-1',
      channelConnectionId: 'conn-1',
      channel: 'telegram',
      channelIdentityId: 'id-1',
      conversationId: 'conv-1',
      channelMessageId: 'cm-1',
      aiMessageId: 'am-1',
      messageType: 'text',
      text: 'Hi from the assistant',
    })
    const assistantResult = await processChannelOutboundById(supabase, 'b-1', assistant.outboundMessageId!)
    expect(assistantResult.status).toBe('sent')

    await sendOperatorChannelMessage(supabase, supabase, 'b-1', 'conv-1', {
      text: 'We got your message',
      clientMessageId: CLIENT_MESSAGE_ID,
    }, 'user-1')
    await flush()

    const detail = await getChannelConversation(supabase, 'b-1', 'conv-1')
    expect(detail!.messages).toHaveLength(3)
    expect(detail!.messages.map((message) => message.source)).toEqual(['channel', 'assistant', 'operator'])
    expect(detail!.messages.map((message) => message.deliveryStatus)).toEqual([null, 'sent', 'sent'])

    const list = await listChannelConversations(supabase, 'b-1')
    expect(list.items).toHaveLength(1)
    expect(list.items[0].messageCount).toBe(3)
    expect(list.items[0].latestMessage?.direction).toBe('outbound')

    await markConversationRead(supabase, supabase, 'b-1', 'conv-1', 'user-1')
    const afterRead = await listChannelConversations(supabase, 'b-1', { unread: false })
    expect(afterRead.items.map((item) => item.conversationId)).toEqual(['conv-1'])
    expect(auditActions(db)).toContain('channel.conversation_read')

    expect(JSON.stringify(db)).not.toContain(BOT_TOKEN)
  })

  it('isolates tenants and keeps history readable after a disconnect, with composer guards failing closed', async () => {
    const db = seedDb()
    const vault = buildVault()
    const supabase = createFakeSupabase(db, vault.handler)
    await setConnectionSecrets(supabase, 'b-1', 'conn-1', { outboundSecret: BOT_TOKEN }, 'user-1')
    mockTelegramResponse(200, { ok: true, result: { message_id: 1 } })

    const list = await listChannelConversations(supabase, 'b-1')
    expect(list.items.map((item) => item.conversationId)).toEqual(['conv-1'])
    expect(await getChannelConversation(supabase, 'b-1', 'conv-x')).toBeNull()
    await expect(markConversationRead(supabase, supabase, 'b-1', 'conv-x', 'user-1')).rejects.toBeInstanceOf(
      ChannelConversationError,
    )

    db.channel_connections[0] = { ...db.channel_connections[0], status: 'disconnected' }

    const detail = await getChannelConversation(supabase, 'b-1', 'conv-1')
    expect(detail!.channelState.connectionStatus).toBe('disconnected')
    expect(detail!.messages).toHaveLength(1)
    expect(detail!.messages[0].text).toBe('Order status?')

    await expect(
      sendOperatorChannelMessage(supabase, supabase, 'b-1', 'conv-1', {
        text: 'Blocked',
        clientMessageId: CLIENT_MESSAGE_ID,
      }, 'user-1'),
    ).rejects.toBeInstanceOf(ChannelDisabledError)

    db.channel_connections[0] = { ...db.channel_connections[0], status: 'connected', outbound_enabled: false }
    await expect(
      sendOperatorChannelMessage(supabase, supabase, 'b-1', 'conv-1', {
        text: 'Also blocked',
        clientMessageId: CLIENT_MESSAGE_ID,
      }, 'user-1'),
    ).rejects.toBeInstanceOf(ChannelDisabledError)

    expect(JSON.stringify(db)).not.toContain(BOT_TOKEN)
  })
})
