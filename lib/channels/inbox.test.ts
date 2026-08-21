import { describe, expect, it } from 'vitest'

import {
  ChannelConversationError,
  ChannelDisabledError,
  ChannelInputError,
} from '@/lib/channels/errors'
import {
  getChannelConversation,
  listChannelConversations,
  markConversationRead,
  markConversationUnread,
  sendOperatorChannelMessage,
} from '@/lib/channels/inbox'
import { createFakeSupabase, type FakeDatabase, type FakeRow } from '@/tests/helpers/fake-supabase-actions'

const CLIENT_MESSAGE_ID = '00000000-0000-4000-8000-000000000001'

function seedDb(): FakeDatabase {
  return {
    ai_conversations: [
      {
        id: 'conv-1',
        business_id: 'b-1',
        channel: 'telegram',
        external_id: 'channel_identity:id-1',
        status: 'open',
        title: null,
        read_at: '2026-08-01T09:45:00.000Z',
        created_at: '2026-08-01T09:00:00.000Z',
        updated_at: '2026-08-01T10:30:00.000Z',
      },
      {
        id: 'conv-2',
        business_id: 'b-1',
        channel: 'whatsapp',
        external_id: 'channel_identity:id-2',
        status: 'open',
        title: 'Order question',
        read_at: null,
        created_at: '2026-08-01T08:00:00.000Z',
        updated_at: '2026-08-01T08:00:00.000Z',
      },
      {
        id: 'conv-3',
        business_id: 'b-1',
        channel: 'web',
        external_id: 'web-customer-3',
        status: 'open',
        title: null,
        read_at: null,
        created_at: '2026-08-01T07:00:00.000Z',
        updated_at: '2026-08-01T07:00:00.000Z',
      },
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
      },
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
        text: 'hello',
        created_at: '2026-08-01T09:30:00.000Z',
      },
      {
        id: 'cm-2',
        business_id: 'b-1',
        conversation_id: 'conv-1',
        channel_identity_id: 'id-1',
        channel: 'telegram',
        direction: 'inbound',
        message_type: 'text',
        text: 'still there',
        created_at: '2026-08-01T10:00:00.000Z',
      },
      {
        id: 'cm-3',
        business_id: 'b-1',
        conversation_id: 'conv-2',
        channel_identity_id: 'id-2',
        channel: 'whatsapp',
        direction: 'inbound',
        message_type: 'text',
        text: 'hi whatsapp',
        created_at: '2026-08-01T08:00:00.000Z',
      },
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
      },
    ],
    channel_outbound_messages: [
      {
        id: 'o-1',
        business_id: 'b-1',
        channel: 'telegram',
        channel_connection_id: 'conn-1',
        channel_identity_id: 'id-1',
        conversation_id: 'conv-1',
        channel_message_id: 'cm-2',
        ai_message_id: 'am-1',
        external_recipient_id: '101',
        source: 'assistant',
        message_type: 'text',
        text: 'reply',
        status: 'sent',
        attempt_count: 1,
        last_error: null,
        created_at: '2026-08-01T10:30:00.000Z',
      },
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
        customer_id: 'c-1',
      },
      {
        id: 'id-2',
        business_id: 'b-1',
        channel_connection_id: 'conn-2',
        channel: 'whatsapp',
        external_user_id: '201',
        external_username: 'wp_person',
        display_name: 'WhatsApp Person',
        customer_id: null,
      },
      {
        id: 'id-x',
        business_id: 'b-2',
        channel_connection_id: 'conn-x',
        channel: 'telegram',
        external_user_id: '301',
        external_username: 'other',
        display_name: 'Other Biz',
        customer_id: null,
      },
    ],
    customers: [
      { id: 'c-1', business_id: 'b-1', name: 'Ada Lovelace' },
    ],
    channel_connections: [
      {
        id: 'conn-1',
        business_id: 'b-1',
        channel: 'telegram',
        display_name: 'Zuma Telegram',
        status: 'connected',
        enabled: true,
        inbound_enabled: true,
        outbound_enabled: true,
        health_status: 'healthy',
        connected_at: '2026-08-01T08:00:00.000Z',
      },
      {
        id: 'conn-2',
        business_id: 'b-1',
        channel: 'whatsapp',
        display_name: 'Zuma WhatsApp',
        status: 'connected',
        enabled: true,
        inbound_enabled: true,
        outbound_enabled: true,
        health_status: 'healthy',
        connected_at: '2026-08-01T08:00:00.000Z',
      },
    ],
    integration_audit_logs: [],
  } as unknown as FakeDatabase
}

function client(db: FakeDatabase) {
  return createFakeSupabase(db)
}

function admin(db: FakeDatabase) {
  return createFakeSupabase(db)
}

function conversationById(db: FakeDatabase, id: string): FakeRow {
  return db.ai_conversations.find((row) => row.id === id)!
}

function auditActions(db: FakeDatabase): string[] {
  return db.integration_audit_logs.map((entry) => entry.action)
}

describe('listChannelConversations', () => {
  it('lists only conversations with channel messages, scoped to the business, newest activity first', async () => {
    const db = seedDb()
    const { items, total } = await listChannelConversations(client(db), 'b-1')

    expect(total).toBe(2)
    expect(items.map((item) => item.conversationId)).toEqual(['conv-1', 'conv-2'])

    const [first, second] = items
    expect(first.channel).toBe('telegram')
    expect(first.messageCount).toBe(3)
    expect(first.latestMessage).toEqual({
      text: 'reply',
      direction: 'outbound',
      createdAt: '2026-08-01T10:30:00.000Z',
      messageType: 'text',
      deliveryStatus: 'sent',
      deliveryErrorCode: null,
      deliveryRetryable: null,
    })
    expect(first.contact).toEqual({ displayName: 'Ada', customerName: 'Ada Lovelace', customerId: 'c-1' })
    expect(first.unread).toBe(true)
    expect(first.unreadCount).toBe(1)
    expect(first.lastActivityAt).toBe('2026-08-01T10:30:00.000Z')

    expect(second.channel).toBe('whatsapp')
    expect(second.contact.displayName).toBe('WhatsApp Person')
    expect(second.messageCount).toBe(1)
    expect(second.latestMessage?.direction).toBe('inbound')
    expect(second.latestMessage?.deliveryStatus).toBeNull()
    expect(second.unreadCount).toBe(1)
  })

  it('never exposes external_user_id or provider-facing recipient ids', async () => {
    const db = seedDb()
    const { items } = await listChannelConversations(client(db), 'b-1')
    const serialized = JSON.stringify(items)
    expect(serialized).not.toContain('external_user_id')
    expect(serialized).not.toContain('101')
    expect(serialized).not.toContain('external_username')
  })

  it('filters by channel, read state and search, and paginates', async () => {
    const db = seedDb()
    const telegramOnly = await listChannelConversations(client(db), 'b-1', { channel: 'telegram' })
    expect(telegramOnly.items.map((item) => item.conversationId)).toEqual(['conv-1'])

    const unreadOnly = await listChannelConversations(client(db), 'b-1', { unread: true })
    expect(unreadOnly.total).toBe(2)

    conversationById(db, 'conv-1').read_at = '2026-08-01T11:00:00.000Z'
    const readOnly = await listChannelConversations(client(db), 'b-1', { unread: false })
    expect(readOnly.items.map((item) => item.conversationId)).toEqual(['conv-1'])

    const byCustomer = await listChannelConversations(client(db), 'b-1', { search: 'Ada' })
    expect(byCustomer.items.map((item) => item.conversationId)).toEqual(['conv-1'])

    const byText = await listChannelConversations(client(db), 'b-1', { search: 'hi' })
    expect(byText.items.map((item) => item.conversationId)).toEqual(['conv-2'])

    const none = await listChannelConversations(client(db), 'b-1', { search: 'nonexistentxyz' })
    expect(none.items).toHaveLength(0)

    const page2 = await listChannelConversations(client(db), 'b-1', { page: 2, pageSize: 1 })
    expect(page2.items.map((item) => item.conversationId)).toEqual(['conv-2'])
    expect(page2.total).toBe(2)
  })
})

describe('getChannelConversation', () => {
  it('returns the merged thread, unread state and channel health for an owned conversation', async () => {
    const db = seedDb()
    const detail = await getChannelConversation(client(db), 'b-1', 'conv-1')

    expect(detail).not.toBeNull()
    expect(detail!.messages.map((message) => message.createdAt)).toEqual([
      '2026-08-01T09:30:00.000Z',
      '2026-08-01T10:00:00.000Z',
      '2026-08-01T10:30:00.000Z',
    ])
    expect(detail!.messages[0]).toMatchObject({
      direction: 'inbound',
      source: 'channel',
      text: 'hello',
      sender: 'Ada',
      deliveryStatus: null,
    })
    expect(detail!.messages[2]).toMatchObject({
      direction: 'outbound',
      source: 'assistant',
      text: 'reply',
      deliveryStatus: 'sent',
    })
    expect(detail!.unread).toBe(true)
    expect(detail!.unreadCount).toBe(1)
    expect(detail!.channelState).toMatchObject({
      connectionStatus: 'connected',
      healthStatus: 'healthy',
      inboundEnabled: true,
      outboundEnabled: true,
      connectedAt: '2026-08-01T08:00:00.000Z',
    })
    expect(detail!.contact).toEqual({ displayName: 'Ada', customerName: 'Ada Lovelace', customerId: 'c-1' })
  })

  it('never exposes recipient raw ids or secrets in the detail payload', async () => {
    const db = seedDb()
    const detail = await getChannelConversation(client(db), 'b-1', 'conv-1')
    const serialized = JSON.stringify(detail)
    expect(serialized).not.toContain('external_user_id')
    expect(serialized).not.toContain('101')
  })

  it('returns null for a conversation owned by another business', async () => {
    const db = seedDb()
    const detail = await getChannelConversation(client(db), 'b-1', 'conv-x')
    expect(detail).toBeNull()
  })

  it('returns null for an unknown conversation', async () => {
    const db = seedDb()
    expect(await getChannelConversation(client(db), 'b-1', 'nope')).toBeNull()
  })
})

describe('markConversationRead / markConversationUnread', () => {
  it('marks read, audits with the actor, and marks unread back', async () => {
    const db = seedDb()
    await markConversationRead(client(db), admin(db), 'b-1', 'conv-1', 'user-1')
    expect(conversationById(db, 'conv-1').read_at).toBeTruthy()
    expect(auditActions(db)).toContain('channel.conversation_read')
    const readEntry = db.integration_audit_logs.find((entry) => entry.action === 'channel.conversation_read')!
    expect(readEntry.actor).toBe('user-1')
    expect(readEntry.business_id).toBe('b-1')
    expect(readEntry.metadata.conversationId).toBe('conv-1')

    await markConversationUnread(client(db), admin(db), 'b-1', 'conv-1', 'user-1')
    expect(conversationById(db, 'conv-1').read_at).toBeNull()
    expect(auditActions(db)).toContain('channel.conversation_unread')
  })

  it('rejects a conversation owned by another business with a 404 error', async () => {
    const db = seedDb()
    await expect(markConversationRead(client(db), admin(db), 'b-1', 'conv-x', 'user-1')).rejects.toBeInstanceOf(
      ChannelConversationError,
    )
    await expect(markConversationUnread(client(db), admin(db), 'b-1', 'nope', 'user-1')).rejects.toBeInstanceOf(
      ChannelConversationError,
    )
  })
})

describe('sendOperatorChannelMessage', () => {
  it('enqueues an operator message through the shared outbound pipeline', async () => {
    const db = seedDb()
    const result = await sendOperatorChannelMessage(client(db), admin(db), 'b-1', 'conv-1', {
      text: 'We got your message',
      clientMessageId: CLIENT_MESSAGE_ID,
    }, 'user-1')

    expect(result.status).toBe('queued')
    const row = db.channel_outbound_messages.find((entry) => entry.client_message_id === CLIENT_MESSAGE_ID)
    expect(row).toMatchObject({
      source: 'operator',
      conversation_id: 'conv-1',
      channel_connection_id: 'conn-1',
      channel_identity_id: 'id-1',
      external_recipient_id: '101',
      ai_message_id: null,
      channel_message_id: null,
      message_type: 'text',
      text: 'We got your message',
    })
    expect(auditActions(db)).toContain('channel.outbound_queued')
    const queued = db.integration_audit_logs.find((entry) => entry.action === 'channel.outbound_queued')!
    expect(queued.metadata.source).toBe('operator')
  })

  it('reports a duplicate for a retried clientMessageId instead of double-sending', async () => {
    const db = seedDb()
    let operatorInserts = 0
    const supabase = createFakeSupabase(db, undefined, undefined, (table) => {
      if (table !== 'channel_outbound_messages') return null
      operatorInserts += 1
      if (operatorInserts > 1) {
        return { error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
      }
      return null
    })

    const first = await sendOperatorChannelMessage(client(db), supabase, 'b-1', 'conv-1', {
      text: 'First',
      clientMessageId: CLIENT_MESSAGE_ID,
    }, 'user-1')
    const second = await sendOperatorChannelMessage(client(db), supabase, 'b-1', 'conv-1', {
      text: 'First retry',
      clientMessageId: CLIENT_MESSAGE_ID,
    }, 'user-1')

    expect(first.status).toBe('queued')
    expect(second.status).toBe('duplicate')
    expect(second.outboundMessageId).toBe(first.outboundMessageId)
    expect(db.channel_outbound_messages.filter((entry) => entry.client_message_id === CLIENT_MESSAGE_ID)).toHaveLength(1)
    expect(auditActions(db)).toContain('channel.outbound_duplicate')
  })

  it('refuses to send to a web conversation', async () => {
    const db = seedDb()
    await expect(
      sendOperatorChannelMessage(client(db), admin(db), 'b-1', 'conv-3', {
        text: 'Hi',
        clientMessageId: CLIENT_MESSAGE_ID,
      }, 'user-1'),
    ).rejects.toBeInstanceOf(ChannelInputError)
  })

  it('refuses to send when no recipient identity is linked', async () => {
    const db = seedDb()
    conversationById(db, 'conv-1').external_id = 'channel_identity:id-9'
    db.channel_messages = db.channel_messages.filter((row) => row.conversation_id !== 'conv-1')
    await expect(
      sendOperatorChannelMessage(client(db), admin(db), 'b-1', 'conv-1', {
        text: 'Hi',
        clientMessageId: CLIENT_MESSAGE_ID,
      }, 'user-1'),
    ).rejects.toBeInstanceOf(ChannelInputError)
  })

  it('fails closed when the connection is disconnected, disabled or outbound-disabled', async () => {
    const disconnected = seedDb()
    disconnected.channel_connections[0] = { ...disconnected.channel_connections[0], status: 'disconnected' }
    await expect(
      sendOperatorChannelMessage(client(disconnected), admin(disconnected), 'b-1', 'conv-1', {
        text: 'Hi',
        clientMessageId: CLIENT_MESSAGE_ID,
      }, 'user-1'),
    ).rejects.toBeInstanceOf(ChannelDisabledError)

    const disabled = seedDb()
    disabled.channel_connections[0] = { ...disabled.channel_connections[0], enabled: false }
    await expect(
      sendOperatorChannelMessage(client(disabled), admin(disabled), 'b-1', 'conv-1', {
        text: 'Hi',
        clientMessageId: CLIENT_MESSAGE_ID,
      }, 'user-1'),
    ).rejects.toBeInstanceOf(ChannelDisabledError)

    const noOutbound = seedDb()
    noOutbound.channel_connections[0] = { ...noOutbound.channel_connections[0], outbound_enabled: false }
    await expect(
      sendOperatorChannelMessage(client(noOutbound), admin(noOutbound), 'b-1', 'conv-1', {
        text: 'Hi',
        clientMessageId: CLIENT_MESSAGE_ID,
      }, 'user-1'),
    ).rejects.toBeInstanceOf(ChannelDisabledError)
  })

  it('rejects empty or oversized message text', async () => {
    const db = seedDb()
    await expect(
      sendOperatorChannelMessage(client(db), admin(db), 'b-1', 'conv-1', {
        text: '   ',
        clientMessageId: CLIENT_MESSAGE_ID,
      }, 'user-1'),
    ).rejects.toBeInstanceOf(ChannelInputError)

    await expect(
      sendOperatorChannelMessage(client(db), admin(db), 'b-1', 'conv-1', {
        text: 'x'.repeat(4001),
        clientMessageId: CLIENT_MESSAGE_ID,
      }, 'user-1'),
    ).rejects.toBeInstanceOf(ChannelInputError)
  })
})
