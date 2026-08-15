import { describe, expect, it } from 'vitest'

import type { AuditLogEntry } from '@/lib/audit'
import type { ActionContext, ActionProposal, ActionRequestRowLike } from '@/lib/actions/types'
import {
  confirmAction,
  handlePendingTurn,
  parseAndPropose,
  proposeAction,
  rejectAction,
} from '@/lib/actions/service'
import { ActionError } from '@/lib/actions/errors'
import {
  createFakeSupabase,
  freshDb,
  orderRow,
  productRow,
  type FakeDatabase,
  type FakeRow,
  type RpcHandler,
} from '@/tests/helpers/fake-supabase-actions'

function asRequestRow(row: FakeRow): ActionRequestRowLike {
  return row as unknown as ActionRequestRowLike
}

interface Harness {
  db: FakeDatabase
  context: ActionContext
  audits: AuditLogEntry[]
  rpcCalls: Array<{ name: string; args: Record<string, unknown> }>
}

const T0 = new Date('2026-07-01T12:00:00Z')

function makeContext(db: FakeDatabase, audits: AuditLogEntry[], rpc: RpcHandler, overrides: Partial<ActionContext> = {}): ActionContext {
  return {
    supabase: createFakeSupabase(db, rpc),
    businessId: 'b-1',
    conversationId: 'conv-1',
    customerId: 'c-1',
    userId: 'user-1',
    audit: async (entry: AuditLogEntry) => {
      audits.push(entry)
    },
    now: () => T0,
    ...overrides,
  }
}

function harness(overrides: Partial<ActionContext> = {}, rpcOverride?: RpcHandler): Harness {
  const db = freshDb()
  const audits: AuditLogEntry[] = []
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = []
  const rpc: RpcHandler = (name, args) => {
    rpcCalls.push({ name, args })
    if (rpcOverride) return rpcOverride(name, args)
    switch (name) {
      case 'create_order':
        return { data: { ok: true, order_id: 'o-new', order_number: 'QTN-20260701-00099', subtotal: 5000, discount: 0, total: 5000 }, error: null }
      case 'set_order_status':
        return { data: { ok: true, order_id: args.p_order_id, from: args.p_new_status === 'confirmed' ? 'pending' : 'confirmed', to: args.p_new_status }, error: null }
      case 'set_order_notes':
        return { data: { ok: true, order_id: args.p_order_id }, error: null }
      default:
        return { data: { ok: true }, error: null }
    }
  }
  const context = makeContext(db, audits, rpc, overrides)
  return { db, context, audits, rpcCalls }
}

const createProposal: ActionProposal = {
  action: 'CREATE_ORDER',
  parameters: { items: [{ sku: 'SUYA-01', quantity: 2 }], notes: 'extra spice' },
}

describe('proposeAction', () => {
  it('persists a proposed CREATE_ORDER and asks the customer to confirm', async () => {
    const { db, context, audits, rpcCalls } = harness()
    db.products = [productRow()]

    const turn = await proposeAction(context, createProposal)

    expect(turn.status).toBe('proposed')
    expect(turn.message).toContain('Spicy Suya x 2')
    expect(turn.message).toContain('5,000.00 NGN')
    expect(turn.message).toContain('Shall I go ahead?')

    expect(db.action_requests).toHaveLength(1)
    const row = db.action_requests[0]
    expect(row.status).toBe('proposed')
    expect(row.action).toBe('CREATE_ORDER')
    expect(row.parameters).toEqual(createProposal.parameters)
    expect(row.customer_id).toBe('c-1')
    expect(rpcCalls).toHaveLength(0)
    expect(audits.map((entry) => entry.action)).toEqual(['action.CREATE_ORDER.proposed'])
  })

  it('requires a verified customer', async () => {
    const { db, context } = harness({ customerId: null })
    db.products = [productRow()]
    await expect(proposeAction(context, createProposal)).rejects.toThrow(ActionError)
  })

  it('turns a cross-tenant SKU into a failed turn (never an order)', async () => {
    const { db, context, audits } = harness()
    db.products = [productRow({ business_id: 'b-2' })]
    db.orders = []

    const turn = await proposeAction(context, createProposal)

    expect(turn.status).toBe('failed')
    expect(turn.message).toContain('could not find')
    expect(db.action_requests[0].status).toBe('failed')
    expect(audits.some((entry) => entry.action === 'action.CREATE_ORDER.failed')).toBe(true)
  })

  it('returns a deterministic failure for an unavailable product', async () => {
    const { db, context } = harness()
    db.products = [productRow({ status: 'archived', availability: 'available' })]

    const turn = await proposeAction(context, createProposal)
    expect(turn.status).toBe('failed')
    expect(turn.message).toContain('not available')
  })
})

describe('confirmAction', () => {
  it('executes a confirmed CREATE_ORDER through the RPCs and records the result', async () => {
    const { db, context, audits, rpcCalls } = harness()
    db.products = [productRow()]

    const proposed = await proposeAction(context, createProposal)
    const row = db.action_requests[0]

    const turn = await confirmAction(context, asRequestRow(row))

    expect(proposed.status).toBe('proposed')
    expect(turn.status).toBe('executed')
    expect(turn.message).toContain('QTN-20260701-00099')
    expect(turn.message).toContain('5,000.00 NGN')

    const rpcNames = rpcCalls.map((call) => call.name)
    expect(rpcNames).toEqual(['create_order', 'set_order_status'])
    expect(rpcCalls[1].args.p_new_status).toBe('confirmed')

    const stored = db.action_requests[0]
    expect(stored.status).toBe('executed')
    expect(stored.result).toMatchObject({ orderNumber: 'QTN-20260701-00099', status: 'confirmed', total: 5000 })
    expect(stored.result).not.toHaveProperty('orderId')
    expect(stored.result).not.toHaveProperty('id')

    const actions = audits.map((entry) => entry.action)
    expect(actions).toEqual(['action.CREATE_ORDER.proposed', 'action.CREATE_ORDER.executed'])
    expect(audits[1].recordId).toBe('o-new')
  })

  it('compensates by cancelling the pending order when auto-confirm fails', async () => {
    const { db, context, audits, rpcCalls } = harness({}, (name, args) => {
      if (name === 'create_order') return { data: { ok: true, order_id: 'o-new', order_number: 'QTN-20260701-00099', subtotal: 5000, discount: 0, total: 5000 }, error: null }
      if (name === 'set_order_status' && args.p_new_status === 'confirmed') {
        return { data: { ok: false, error: 'insufficient_stock', product: 'Spicy Suya', available: 1 }, error: null }
      }
      return { data: { ok: true }, error: null }
    })
    db.products = [productRow()]

    await proposeAction(context, createProposal)
    const turn = await confirmAction(context, asRequestRow(db.action_requests[0]))

    expect(turn.status).toBe('failed')
    expect(turn.message.toLowerCase()).toContain('out of stock')
    expect(db.action_requests[0].status).toBe('failed')
    expect(audits.some((entry) => entry.action === 'action.CREATE_ORDER.failed')).toBe(true)
    expect(rpcCalls.map((call) => call.name)).toEqual(['create_order', 'set_order_status', 'set_order_status'])
    expect(rpcCalls[2].args.p_new_status).toBe('cancelled')
  })
})

describe('decline', () => {
  it('rejects the pending proposal', async () => {
    const { db, context, audits } = harness()
    db.products = [productRow()]
    await proposeAction(context, createProposal)

    const turn = await rejectAction(context, asRequestRow(db.action_requests[0]))

    expect(turn.status).toBe('rejected')
    expect(turn.message).toContain("I've dropped that")
    expect(db.action_requests[0].status).toBe('rejected')
    expect(audits.some((entry) => entry.action === 'action.CREATE_ORDER.rejected')).toBe(true)
  })
})

describe('expiry', () => {
  it('expires an old proposal on confirmation', async () => {
    const { db, context, audits } = harness()
    db.products = [productRow()]
    await proposeAction(context, createProposal)
    const proposedAt = T0.getTime() + 20 * 60 * 1000

    const later = makeContext(db, audits, () => ({ data: { ok: true }, error: null }), { now: () => new Date(proposedAt) })
    const turn = await confirmAction(later, asRequestRow(db.action_requests[0]))

    expect(turn.status).toBe('expired')
    expect(db.action_requests[0].status).toBe('expired')
    expect((db.action_requests[0].error as { reason?: string }).reason).toBe('ttl')
    expect(audits.some((entry) => entry.action === 'action.CREATE_ORDER.expired')).toBe(true)
  })
})

describe('idempotency and supersede', () => {
  it('never creates a second active proposal for the same identity', async () => {
    const { db, context } = harness()
    db.products = [productRow()]

    await proposeAction(context, createProposal)
    const second = await proposeAction(context, createProposal)

    expect(second.status).toBe('proposed')
    expect(second.message).toBe("That request has already been received and is being handled.")
    expect(db.action_requests).toHaveLength(1)
  })

  it('replays an executed UPDATE_ORDER instead of re-running it', async () => {
    const { db, context, rpcCalls } = harness()
    db.orders = [orderRow()]

    const first = await proposeAction(context, { action: 'UPDATE_ORDER', parameters: { order_number: 'QTN-20260701-00001', notes: 'call on arrival' } })
    expect(first.status).toBe('executed')
    expect(rpcCalls.map((call) => call.name)).toEqual(['set_order_notes'])

    const second = await proposeAction(context, { action: 'UPDATE_ORDER', parameters: { order_number: 'QTN-20260701-00001', notes: 'call on arrival' } })
    expect(second.status).toBe('executed')
    expect(second.message).toContain('QTN-20260701-00001')
    expect(rpcCalls.filter((call) => call.name === 'set_order_notes')).toHaveLength(1)
    expect(db.action_requests).toHaveLength(1)
  })

  it('supersedes an older pending proposal of a different identity', async () => {
    const { db, context, audits } = harness()
    db.products = [productRow()]
    db.orders = [orderRow()]

    await proposeAction(context, createProposal)
    const cancel = await proposeAction(context, { action: 'CANCEL_ORDER', parameters: { order_number: 'QTN-20260701-00001' } })

    expect(cancel.status).toBe('proposed')
    const statuses = db.action_requests.map((row) => row.status)
    expect(statuses).toEqual(['expired', 'proposed'])
    expect((db.action_requests[0].error as { reason?: string }).reason).toBe('superseded')
    expect(audits.some((entry) => entry.action === 'action.CANCEL_ORDER.proposed')).toBe(true)
    expect(audits.some((entry) => entry.action === 'action.CREATE_ORDER.expired')).toBe(true)
  })

  it('allows a fresh proposal after a failed one', async () => {
    const { db, context } = harness({ customerId: 'c-1' })
    db.products = [productRow({ business_id: 'b-2' })]
    const failed = await proposeAction(context, createProposal)
    expect(failed.status).toBe('failed')

    db.products = [productRow()]
    const fresh = await proposeAction(context, createProposal)
    expect(fresh.status).toBe('proposed')
    expect(db.action_requests).toHaveLength(2)
  })
})

describe('CANCEL_ORDER', () => {
  it('cancels a customer-owned order', async () => {
    const { db, context, audits } = harness()
    db.orders = [orderRow({ status: 'confirmed', payment_status: 'paid' })]

    await proposeAction(context, { action: 'CANCEL_ORDER', parameters: { order_number: 'QTN-20260701-00001' } })
    const turn = await confirmAction(context, asRequestRow(db.action_requests[0]))

    expect(turn.status).toBe('executed')
    expect(turn.message).toContain('QTN-20260701-00001')
    expect(turn.message).toContain('refund')
    expect(db.action_requests[0].status).toBe('executed')
    expect(audits.some((entry) => entry.action === 'action.CANCEL_ORDER.executed')).toBe(true)
  })

  it('cannot find an order owned by another customer', async () => {
    const { db, context } = harness()
    db.orders = [orderRow({ customer_id: 'c-2' })]

    const turn = await proposeAction(context, { action: 'CANCEL_ORDER', parameters: { order_number: 'QTN-20260701-00001' } })

    expect(turn.status).toBe('failed')
    expect(turn.message.toLowerCase()).toContain("couldn't find that order")
    expect((db.action_requests[0].error as { code: string }).code).toBe('ORDER_NOT_FOUND')
  })

  it('cannot cancel a completed order', async () => {
    const { db, context } = harness()
    db.orders = [orderRow({ status: 'completed' })]

    await proposeAction(context, { action: 'CANCEL_ORDER', parameters: { order_number: 'QTN-20260701-00001' } })
    const turn = await confirmAction(context, asRequestRow(db.action_requests[0]))

    expect(turn.status).toBe('failed')
    expect(turn.message.toLowerCase()).toContain('cannot be cancelled')
  })
})

describe('handlePendingTurn', () => {
  it('confirms on an unambiguous "yes"', async () => {
    const { db, context } = harness()
    db.products = [productRow()]
    await proposeAction(context, createProposal)

    const turn = await handlePendingTurn(context, 'yes')
    expect(turn?.status).toBe('executed')
  })

  it('rejects on an unambiguous "no"', async () => {
    const { db, context } = harness()
    db.products = [productRow()]
    await proposeAction(context, createProposal)

    const turn = await handlePendingTurn(context, 'no thanks')
    expect(turn?.status).toBe('rejected')
  })

  it('falls through for ordinary chat', async () => {
    const { db, context } = harness()
    db.products = [productRow()]
    await proposeAction(context, createProposal)

    const turn = await handlePendingTurn(context, 'what time do you close?')
    expect(turn).toBeNull()
  })

  it('returns null when nothing is pending', async () => {
    const { context } = harness()
    expect(await handlePendingTurn(context, 'yes')).toBeNull()
  })
})

describe('parseAndPropose', () => {
  it('handles an invalid action marker without trusting the model text', async () => {
    const { db, context } = harness()
    db.products = [productRow()]

    const turn = await parseAndPropose(context, '<action>{not json}</action>')
    expect(turn?.status).toBe('failed')
    expect(db.action_requests).toHaveLength(0)
  })

  it('turns a valid proposal into a persisted turn', async () => {
    const { db, context } = harness()
    db.products = [productRow()]

    const turn = await parseAndPropose(
      context,
      '<action>{"action":"CREATE_ORDER","parameters":{"items":[{"sku":"SUYA-01","quantity":1}]}}</action>',
    )
    expect(turn?.status).toBe('proposed')
    expect(db.action_requests).toHaveLength(1)
  })
})

describe('UPDATE_ORDER', () => {
  it('updates notes without asking for confirmation', async () => {
    const { db, context, rpcCalls } = harness()
    db.orders = [orderRow({ status: 'pending' })]

    const turn = await proposeAction(context, { action: 'UPDATE_ORDER', parameters: { order_number: 'QTN-20260701-00001', notes: 'please call on arrival' } })

    expect(turn.status).toBe('executed')
    expect(rpcCalls.map((call) => call.name)).toEqual(['set_order_notes'])
    expect(db.action_requests[0].status).toBe('executed')
    expect(turn.message).toContain('QTN-20260701-00001')
  })

  it('cannot update a completed order', async () => {
    const { db, context } = harness()
    db.orders = [orderRow({ status: 'completed' })]

    const turn = await proposeAction(context, { action: 'UPDATE_ORDER', parameters: { order_number: 'QTN-20260701-00001', notes: 'hi' } })
    expect(turn.status).toBe('failed')
    expect((db.action_requests[0].error as { code: string }).code).toBe('INVALID_ORDER_STATE')
  })
})
