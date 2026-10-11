import { describe, expect, it, vi } from 'vitest'

import { createFakeSupabase, type FakeDatabase } from '../../tests/helpers/fake-supabase-actions'

import { confirmOrderStock, notifyCustomer, resolveCustomerRecipient, settlePaidOrder } from './settlement'

const INPUT = {
  businessId: 'b-1',
  orderId: 'o-1',
  orderNumber: 'QTN-1',
  amount: 5000,
  currency: 'NGN',
  customerId: 'c-1',
}

function deps(overrides: Record<string, unknown> = {}) {
  return {
    confirmStock: vi.fn(async () => ({ ok: true, status: 'confirmed' })),
    notifyOwner: vi.fn(async () => undefined),
    notifyCustomer: vi.fn(async () => undefined),
    ...overrides,
  }
}

function dbWithRecipient(): FakeDatabase {
  return {
    ai_conversations: [
      { id: 'conv-1', business_id: 'b-1', customer_id: 'c-1', updated_at: '2026-07-01T00:00:00Z' },
    ],
    channel_identities: [
      {
        id: 'id-1',
        business_id: 'b-1',
        customer_id: 'c-1',
        channel: 'telegram',
        channel_connection_id: 'conn-1',
        external_user_id: 'tg-123',
        last_seen_at: '2026-07-01T00:00:00Z',
      },
    ],
    channel_outbound_messages: [],
    orders: [],
    action_requests: [],
  }
}

describe('confirmOrderStock', () => {
  it('calls the service-role RPC with business and order', async () => {
    const rpc = vi.fn(async () => ({ data: { ok: true, status: 'confirmed' }, error: null }))
    const admin = { rpc } as never

    await expect(confirmOrderStock(admin, { businessId: 'b-1', orderId: 'o-1' })).resolves.toEqual({ ok: true, status: 'confirmed' })
    expect(rpc).toHaveBeenCalledWith('confirm_order_stock', { p_business_id: 'b-1', p_order_id: 'o-1' })
  })

  it('maps an RPC error to a failed result', async () => {
    const admin = { rpc: vi.fn(async () => ({ data: null, error: { message: 'boom' } })) } as never
    await expect(confirmOrderStock(admin, { businessId: 'b-1', orderId: 'o-1' })).resolves.toEqual({ ok: false, error: 'boom' })
  })
})

describe('settlePaidOrder', () => {
  it('confirms stock, notifies the owner, and messages the customer', async () => {
    const d = deps()
    const result = await settlePaidOrder({} as never, INPUT, d as never)

    expect(result.stock).toEqual({ ok: true, status: 'confirmed' })
    expect(d.confirmStock).toHaveBeenCalledWith(expect.anything(), { businessId: 'b-1', orderId: 'o-1' })
    expect(d.notifyOwner).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ businessId: 'b-1', orderNumber: 'QTN-1', stockError: undefined }))
    expect(d.notifyCustomer).toHaveBeenCalledWith(expect.anything(), INPUT)
  })

  it('surfaces a stock failure to the owner but still notifies', async () => {
    const d = deps({ confirmStock: vi.fn(async () => ({ ok: false, error: 'insufficient_stock' })) })
    await settlePaidOrder({} as never, INPUT, d as never)

    expect(d.notifyOwner).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ stockError: 'insufficient_stock' }))
    expect(d.notifyCustomer).toHaveBeenCalled()
  })

  it('never throws when a side effect fails', async () => {
    const d = deps({
      confirmStock: vi.fn(async () => {
        throw new Error('rpc down')
      }),
      notifyCustomer: vi.fn(async () => {
        throw new Error('enqueue down')
      }),
    })

    await expect(settlePaidOrder({} as never, INPUT, d as never)).resolves.toEqual({ stock: { ok: false, error: 'rpc down' } })
  })
})

describe('resolveCustomerRecipient', () => {
  it('resolves the most recent conversation + channel identity', async () => {
    const admin = createFakeSupabase(dbWithRecipient())
    await expect(resolveCustomerRecipient(admin, { businessId: 'b-1', customerId: 'c-1' })).resolves.toEqual({
      conversationId: 'conv-1',
      channelIdentityId: 'id-1',
      channelConnectionId: 'conn-1',
      channel: 'telegram',
    })
  })

  it('returns null when the customer has no channel identity', async () => {
    const db = dbWithRecipient()
    db.channel_identities = []
    const admin = createFakeSupabase(db)
    await expect(resolveCustomerRecipient(admin, { businessId: 'b-1', customerId: 'c-1' })).resolves.toBeNull()
  })
})

describe('notifyCustomer', () => {
  it('enqueues a receipt through the outbound queue', async () => {
    const db = dbWithRecipient()
    await notifyCustomer(createFakeSupabase(db), INPUT)

    expect(db.channel_outbound_messages).toHaveLength(1)
    expect(db.channel_outbound_messages[0]).toMatchObject({
      business_id: 'b-1',
      channel: 'telegram',
      channel_connection_id: 'conn-1',
      channel_identity_id: 'id-1',
      conversation_id: 'conv-1',
      source: 'operator',
      message_type: 'text',
    })
    expect(String(db.channel_outbound_messages[0].text)).toMatch(/QTN-1/)
  })

  it('skips silently when there is no reachable channel', async () => {
    const db = dbWithRecipient()
    db.channel_identities = []
    await expect(notifyCustomer(createFakeSupabase(db), INPUT)).resolves.toBeUndefined()
    expect(db.channel_outbound_messages).toHaveLength(0)
  })
})
