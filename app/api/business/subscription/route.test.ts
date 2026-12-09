import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createFakeSupabase } from '../../../../tests/helpers/fake-supabase-actions'

const mocks = vi.hoisted(() => ({
  requireBusinessAccess: vi.fn(),
  requireBusinessManagerAccess: vi.fn(),
  writeAuditLog: vi.fn(),
  admin: null as unknown,
}))

vi.mock('@/lib/auth/route-protection', () => ({
  requireBusinessAccess: mocks.requireBusinessAccess,
  requireBusinessManagerAccess: mocks.requireBusinessManagerAccess,
  isProtectedContext: (value: unknown) => Boolean(value && typeof value === 'object' && 'userId' in value && 'userEmail' in value),
}))
vi.mock('@/lib/auth/supabase-server', () => ({
  createAdminSupabaseClient: () => mocks.admin,
}))
vi.mock('@/lib/audit', () => ({
  auditContextFromRequest: () => ({ ipAddress: '127.0.0.1' }),
  writeAuditLog: mocks.writeAuditLog,
}))

import { DELETE, GET, POST } from './route'
import { NextResponse } from 'next/server'

const manager = { userId: 'user-1', userEmail: 'owner@example.test', businessId: 'business-1', role: 'owner' }

function makeSubscription(businessId = 'business-1') {
  return {
    id: 'sub-1',
    business_id: businessId,
    status: 'active',
    cancel_at_period_end: false,
    current_period_end: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    created_at: new Date().toISOString(),
    plans: { name: 'Starter', code: 'starter' },
  }
}

function request(method: string, businessId: string): Request {
  return new Request('https://qotan.test/api/business/subscription', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessId }),
  })
}

describe('/api/business/subscription', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.admin = createFakeSupabase({ action_requests: [], subscriptions: [makeSubscription()] })
    mocks.requireBusinessAccess.mockResolvedValue(manager)
    mocks.requireBusinessManagerAccess.mockResolvedValue(manager)
  })

  it('requires business membership and returns only the requested tenant subscription', async () => {
    const response = await GET(new Request('https://qotan.test/api/business/subscription?businessId=business-2'))
    expect(mocks.requireBusinessAccess).toHaveBeenCalledWith('business-2')
    await expect(response.json()).resolves.toEqual({ ok: true, data: { subscription: null } })
  })

  it('blocks cancellation when manager authorization fails', async () => {
    mocks.requireBusinessManagerAccess.mockResolvedValue(NextResponse.json({ error: 'Forbidden' }, { status: 403 }))
    const response = await POST(request('POST', 'business-1'))
    expect(response.status).toBe(403)
    expect(mocks.writeAuditLog).not.toHaveBeenCalled()
  })

  it('schedules access end, keeps the paid status, and writes the established audit event', async () => {
    const response = await POST(request('POST', 'business-1'))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      data: { subscription: { id: 'sub-1', status: 'active', cancelAtPeriodEnd: true } },
    })
    expect(mocks.requireBusinessManagerAccess).toHaveBeenCalledWith('business-1')
    expect(mocks.writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      businessId: 'business-1',
      action: 'subscription.cancel_scheduled',
      tableName: 'subscriptions',
      recordId: 'sub-1',
      newData: expect.objectContaining({ cancel_at_period_end: true }),
    }), { ipAddress: '127.0.0.1' })
  })

  it('allows a manager to undo a scheduled cancellation', async () => {
    const database = { action_requests: [], subscriptions: [makeSubscription()] }
    database.subscriptions[0].cancel_at_period_end = true
    mocks.admin = createFakeSupabase(database)

    const response = await DELETE(request('DELETE', 'business-1'))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      data: { subscription: { status: 'active', cancelAtPeriodEnd: false } },
    })
    expect(mocks.writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      action: 'subscription.cancel_schedule_revoked',
      newData: expect.objectContaining({ cancel_at_period_end: false }),
    }), { ipAddress: '127.0.0.1' })
  })
})
