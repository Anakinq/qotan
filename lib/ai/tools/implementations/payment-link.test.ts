import { describe, expect, it, vi, beforeEach } from 'vitest'

import { createFakeSupabase, orderRow, type FakeDatabase } from '../../../../tests/helpers/fake-supabase-actions'
import type { ToolContext } from '../types'

const createPaymentLink = vi.fn()

vi.mock('@/lib/payments', () => ({
  createPaymentLink: (...args: unknown[]) => createPaymentLink(...args),
}))

import { createPaymentLinkTool } from './payment-link'

function makeCtx(db: FakeDatabase, overrides: Partial<ToolContext> = {}): ToolContext {
  const admin = createFakeSupabase(db)
  return {
    supabase: admin,
    admin,
    businessId: 'b-1',
    conversationId: 'conv-1',
    customerId: 'c-1',
    userId: null,
    isManager: false,
    ...overrides,
  }
}

function freshDb(): FakeDatabase {
  return {
    orders: [],
    customers: [{ id: 'c-1', business_id: 'b-1', email: 'buyer@example.com' }],
    action_requests: [],
  }
}

beforeEach(() => {
  createPaymentLink.mockReset()
})

describe('create_payment_link tool', () => {
  it('creates a link for an order resolved by order number', async () => {
    const db = freshDb()
    db.orders.push(orderRow({ id: 'o-1', order_number: 'QTN-1' }))
    createPaymentLink.mockResolvedValue({
      ok: true,
      paymentLink: 'https://pay/x',
      reference: 'ref-1',
      orderNumber: 'QTN-1',
      amount: 5000,
      currency: 'NGN',
    })

    const result = await createPaymentLinkTool.execute(makeCtx(db), { order_number: 'QTN-1' })

    expect(result.success).toBe(true)
    expect(result.data).toMatchObject({ available: true, paymentLink: 'https://pay/x', amount: 5000 })
    const [, input] = createPaymentLink.mock.calls[0]
    expect(input.order).toMatchObject({ order_number: 'QTN-1', total: 5000 })
    expect(input.customerEmail).toBe('buyer@example.com')
  })

  it('falls back to the customer most recent open order', async () => {
    const db = freshDb()
    db.orders.push(orderRow({ id: 'o-old', order_number: 'QTN-OLD', created_at: '2026-06-01T00:00:00Z' }))
    db.orders.push(orderRow({ id: 'o-new', order_number: 'QTN-NEW', created_at: '2026-07-01T00:00:00Z' }))
    createPaymentLink.mockResolvedValue({ ok: true, paymentLink: 'https://pay/y', reference: 'ref-2', orderNumber: 'QTN-NEW', amount: 5000, currency: 'NGN' })

    const result = await createPaymentLinkTool.execute(makeCtx(db), {})

    expect(result.data).toMatchObject({ available: true })
    const [, input] = createPaymentLink.mock.calls[0]
    expect(input.order.order_number).toBe('QTN-NEW')
  })

  it('reports not-configured softly without leaking details', async () => {
    const db = freshDb()
    db.orders.push(orderRow({ id: 'o-1', order_number: 'QTN-1' }))
    createPaymentLink.mockResolvedValue({ ok: false, reason: 'not_configured' })

    const result = await createPaymentLinkTool.execute(makeCtx(db), { order_number: 'QTN-1' })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/not available/i)
  })

  it('tells the customer to share an order number when none can be found', async () => {
    const db = freshDb()
    const result = await createPaymentLinkTool.execute(makeCtx(db, { customerId: null }), {})

    expect(result.success).toBe(true)
    expect(result.data).toMatchObject({ available: false })
    expect(createPaymentLink).not.toHaveBeenCalled()
  })

  it('returns available:false when the order number is unknown', async () => {
    const db = freshDb()
    const result = await createPaymentLinkTool.execute(makeCtx(db), { order_number: 'NOPE' })

    expect(result.data).toMatchObject({ available: false })
  })

  it('refuses a cancelled order', async () => {
    const db = freshDb()
    db.orders.push(orderRow({ id: 'o-1', order_number: 'QTN-1', status: 'cancelled' }))

    const result = await createPaymentLinkTool.execute(makeCtx(db), { order_number: 'QTN-1' })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/cancelled/i)
    expect(createPaymentLink).not.toHaveBeenCalled()
  })

  it('recognizes an already-paid order', async () => {
    const db = freshDb()
    db.orders.push(orderRow({ id: 'o-1', order_number: 'QTN-1', payment_status: 'paid' }))

    const result = await createPaymentLinkTool.execute(makeCtx(db), { order_number: 'QTN-1' })

    expect(result.data).toMatchObject({ available: false, alreadyPaid: true })
    expect(createPaymentLink).not.toHaveBeenCalled()
  })

  it('declares a safe, manager-free schema', () => {
    expect(createPaymentLinkTool.name).toBe('create_payment_link')
    expect(createPaymentLinkTool.requiresManager).toBe(false)
    expect(createPaymentLinkTool.parameterSchema).toMatchObject({ type: 'object' })
  })
})
