import { describe, expect, it, vi } from 'vitest'

const { mockList, mockGet, mockRead, mockUnread, mockSend } = vi.hoisted(() => ({
  mockList: vi.fn(async (): Promise<{ items: Array<{ conversationId: string }>; total: number }> => ({ items: [], total: 0 })),
  mockGet: vi.fn(async (): Promise<{ conversationId: string; messages: unknown[] } | null> => null),
  mockRead: vi.fn(async () => {}),
  mockUnread: vi.fn(async () => {}),
  mockSend: vi.fn(async () => ({ status: 'queued', outboundMessageId: 'o-1' })),
}))

vi.mock('@/lib/auth/supabase-server', () => ({
  createAdminSupabaseClient: () => ({}),
  createServerSupabaseClient: () => ({}),
}))
vi.mock('@/lib/auth/route-protection', () => ({
  requireBusinessAccess: async () => ({ userId: 'user-1', userEmail: 'owner@qotan.example', role: 'owner' }),
  requireBusinessManagerAccess: async () => ({ userId: 'user-1', userEmail: 'owner@qotan.example', role: 'owner' }),
  isProtectedContext: () => true,
}))
vi.mock('@/lib/channels/inbox', () => ({
  getChannelConversation: mockGet,
  listChannelConversations: mockList,
  markConversationRead: mockRead,
  markConversationUnread: mockUnread,
  sendOperatorChannelMessage: mockSend,
}))

import { GET as listGET } from '@/app/api/business/channels/conversations/route'
import { GET as detailGET } from '@/app/api/business/channels/conversations/[conversationId]/route'
import { POST as readPOST } from '@/app/api/business/channels/conversations/[conversationId]/read/route'
import { POST as unreadPOST } from '@/app/api/business/channels/conversations/[conversationId]/unread/route'
import { POST as sendPOST } from '@/app/api/business/channels/conversations/[conversationId]/messages/route'

describe('GET /api/business/channels/conversations', () => {
  it('requires businessId', async () => {
    const response = await listGET(new Request('https://qotan.example.com/api/business/channels/conversations'))
    expect(response.status).toBe(400)
    expect(mockList).not.toHaveBeenCalled()
  })

  it('rejects an invalid query (unknown status)', async () => {
    const response = await listGET(
      new Request('https://qotan.example.com/api/business/channels/conversations?businessId=b-1&status=bogus'),
    )
    expect(response.status).toBe(400)
    expect(mockList).not.toHaveBeenCalled()
  })

  it('lists conversations with parsed query defaults', async () => {
    mockList.mockResolvedValueOnce({ items: [{ conversationId: 'conv-1' }], total: 1 })
    const response = await listGET(
      new Request('https://qotan.example.com/api/business/channels/conversations?businessId=b-1&channel=telegram&unread=true&search=Ada'),
    )
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(mockList).toHaveBeenCalledWith({}, 'b-1', {
      channel: 'telegram',
      unread: true,
      search: 'Ada',
      page: 1,
      pageSize: 25,
    })
  })
})

describe('GET /api/business/channels/conversations/[conversationId]', () => {
  it('requires businessId', async () => {
    const response = await detailGET(
      new Request('https://qotan.example.com/api/business/channels/conversations/conv-1'),
      { params: Promise.resolve({ conversationId: 'conv-1' }) },
    )
    expect(response.status).toBe(400)
    expect(mockGet).not.toHaveBeenCalled()
  })

  it('returns 404 with the canonical code when the conversation is not found', async () => {
    mockGet.mockResolvedValueOnce(null)
    const response = await detailGET(
      new Request('https://qotan.example.com/api/business/channels/conversations/conv-1?businessId=b-1'),
      { params: Promise.resolve({ conversationId: 'conv-1' }) },
    )
    expect(response.status).toBe(404)
    const body = await response.json()
    expect(body.code).toBe('CHANNEL_CONVERSATION_NOT_FOUND')
  })

  it('returns the conversation detail', async () => {
    mockGet.mockResolvedValueOnce({ conversationId: 'conv-1', messages: [] })
    const response = await detailGET(
      new Request('https://qotan.example.com/api/business/channels/conversations/conv-1?businessId=b-1'),
      { params: Promise.resolve({ conversationId: 'conv-1' }) },
    )
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.conversationId).toBe('conv-1')
    expect(mockGet).toHaveBeenCalledWith({}, 'b-1', 'conv-1')
  })
})

describe('POST /api/business/channels/conversations/[conversationId]/read and /unread', () => {
  it('marks a conversation read with the acting manager', async () => {
    const response = await readPOST(
      new Request('https://qotan.example.com/api/business/channels/conversations/conv-1/read?businessId=b-1'),
      { params: Promise.resolve({ conversationId: 'conv-1' }) },
    )
    expect(response.status).toBe(200)
    expect(mockRead).toHaveBeenCalledWith({}, {}, 'b-1', 'conv-1', 'user-1')
  })

  it('marks a conversation unread with the acting manager', async () => {
    const response = await unreadPOST(
      new Request('https://qotan.example.com/api/business/channels/conversations/conv-1/unread?businessId=b-1'),
      { params: Promise.resolve({ conversationId: 'conv-1' }) },
    )
    expect(response.status).toBe(200)
    expect(mockUnread).toHaveBeenCalledWith({}, {}, 'b-1', 'conv-1', 'user-1')
  })
})

describe('POST /api/business/channels/conversations/[conversationId]/messages', () => {
  it('requires businessId', async () => {
    const response = await sendPOST(
      new Request('https://qotan.example.com/api/business/channels/conversations/conv-1/messages'),
      { params: Promise.resolve({ conversationId: 'conv-1' }) },
    )
    expect(response.status).toBe(400)
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('rejects empty text or a non-uuid clientMessageId before touching the service', async () => {
    const empty = await sendPOST(
      new Request('https://qotan.example.com/api/business/channels/conversations/conv-1/messages?businessId=b-1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '', clientMessageId: '00000000-0000-4000-8000-000000000001' }),
      }),
      { params: Promise.resolve({ conversationId: 'conv-1' }) },
    )
    expect(empty.status).toBe(400)
    expect(mockSend).not.toHaveBeenCalled()

    const badId = await sendPOST(
      new Request('https://qotan.example.com/api/business/channels/conversations/conv-1/messages?businessId=b-1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'hi', clientMessageId: 'not-a-uuid' }),
      }),
      { params: Promise.resolve({ conversationId: 'conv-1' }) },
    )
    expect(badId.status).toBe(400)
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('sends an operator message through the inbox service', async () => {
    mockSend.mockResolvedValueOnce({ status: 'queued', outboundMessageId: 'o-1' })
    const response = await sendPOST(
      new Request('https://qotan.example.com/api/business/channels/conversations/conv-1/messages?businessId=b-1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: 'We got your message',
          clientMessageId: '00000000-0000-4000-8000-000000000001',
        }),
      }),
      { params: Promise.resolve({ conversationId: 'conv-1' }) },
    )
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data).toEqual({ status: 'queued', outboundMessageId: 'o-1' })
    expect(mockSend).toHaveBeenCalledWith(
      {},
      {},
      'b-1',
      'conv-1',
      { text: 'We got your message', clientMessageId: '00000000-0000-4000-8000-000000000001' },
      'user-1',
    )
  })
})
