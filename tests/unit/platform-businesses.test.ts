import { describe, expect, it } from 'vitest'

import { NotFoundError } from '@/lib/errors'
import { toggleBusinessSuspension, type PlatformBusinessDb } from '@/lib/platform/businesses'
import { createFakeSupabase, type FakeDatabase } from '@/tests/helpers/fake-supabase-actions'

const ACTOR = { userId: 'owner-1', email: 'owner@qotan.test' }

function seedDb(status = 'active'): FakeDatabase {
  return {
    businesses: [{ id: 'biz-1', status }],
    platform_audit_logs: [],
  } as unknown as FakeDatabase
}

function client(db: FakeDatabase): PlatformBusinessDb {
  return createFakeSupabase(db) as unknown as PlatformBusinessDb
}

describe('toggleBusinessSuspension', () => {
  it('suspends an active business and writes a platform audit entry', async () => {
    const db = seedDb('active')
    const result = await toggleBusinessSuspension(client(db), 'biz-1', ACTOR)

    expect(result).toEqual({ previousStatus: 'active', status: 'suspended', action: 'BUSINESS_SUSPENDED' })
    expect(db.businesses[0].status).toBe('suspended')

    expect(db.platform_audit_logs).toHaveLength(1)
    expect(db.platform_audit_logs[0]).toMatchObject({
      actor_id: 'owner-1',
      actor_email: 'owner@qotan.test',
      action: 'BUSINESS_SUSPENDED',
      target_type: 'business',
      target_id: 'biz-1',
      business_id: 'biz-1',
      metadata: { from: 'active', to: 'suspended' },
    })
  })

  it('reactivates a suspended business', async () => {
    const db = seedDb('suspended')
    const result = await toggleBusinessSuspension(client(db), 'biz-1', ACTOR)

    expect(result).toEqual({ previousStatus: 'suspended', status: 'active', action: 'BUSINESS_REACTIVATED' })
    expect(db.businesses[0].status).toBe('active')
    expect(db.platform_audit_logs[0].action).toBe('BUSINESS_REACTIVATED')
    expect(db.platform_audit_logs[0].metadata).toEqual({ from: 'suspended', to: 'active' })
  })

  it('treats any non-suspended status as suspendable', async () => {
    const db = seedDb('trial')
    const result = await toggleBusinessSuspension(client(db), 'biz-1', ACTOR)

    expect(result.status).toBe('suspended')
    expect(db.businesses[0].status).toBe('suspended')
  })

  it('throws NotFoundError for an unknown business and writes no audit row', async () => {
    const db = seedDb('active')
    await expect(toggleBusinessSuspension(client(db), 'missing', ACTOR)).rejects.toBeInstanceOf(NotFoundError)
    expect(db.platform_audit_logs).toHaveLength(0)
  })
})
