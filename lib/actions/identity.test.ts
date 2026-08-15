import { describe, expect, it } from 'vitest'

import { verifyConversationCustomer } from '@/lib/actions/identity'
import {
  createFakeSupabase,
  freshDb,
  type FakeDatabase,
  type FakeRow,
} from '@/tests/helpers/fake-supabase-actions'

function customerDb(): FakeDatabase {
  const db = freshDb()
  db.customers = [
    { id: 'c-1', business_id: 'b-1', name: 'Ada' },
    { id: 'c-foreign', business_id: 'b-9', name: 'Foreign' },
  ] as FakeRow[]
  return db
}

describe('verifyConversationCustomer', () => {
  it('accepts a customer that belongs to the business', async () => {
    const db = customerDb()
    const result = await verifyConversationCustomer(createFakeSupabase(db), 'b-1', 'c-1')
    expect(result).toEqual({ ok: true, customerId: 'c-1' })
  })

  it('rejects a customer that belongs to another business', async () => {
    const db = customerDb()
    const result = await verifyConversationCustomer(createFakeSupabase(db), 'b-1', 'c-foreign')
    expect(result).toEqual({ ok: false })
  })

  it('rejects a customer id that does not exist anywhere', async () => {
    const db = customerDb()
    const result = await verifyConversationCustomer(createFakeSupabase(db), 'b-1', 'c-unknown')
    expect(result).toEqual({ ok: false })
  })

  it('allows an absent identity (null) so unverified conversations still work safely', async () => {
    const db = customerDb()
    const result = await verifyConversationCustomer(createFakeSupabase(db), 'b-1', null)
    expect(result).toEqual({ ok: true, customerId: null })
  })
})
