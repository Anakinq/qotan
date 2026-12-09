import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  requireBusinessAccess: vi.fn(),
  getCurrentUser: vi.fn(),
  createAdminSupabaseClient: vi.fn(),
  createServerSupabaseClient: vi.fn(),
  rpc: vi.fn(),
  membership: { data: { id: 'member-a' }, error: null as null | { message: string } },
  business: { data: { id: 'business-a', deleted_at: '2026-01-01T00:00:00.000Z' }, error: null as null | { message: string } },
}))

vi.mock('@/lib/auth/route-protection', () => ({
  requireBusinessAccess: mocks.requireBusinessAccess,
  isProtectedContext: (value: unknown) =>
    Boolean(value && typeof value === 'object' && 'userId' in value && 'userEmail' in value),
}))

vi.mock('@/lib/auth/supabase-server', () => ({
  getCurrentUser: mocks.getCurrentUser,
  createAdminSupabaseClient: mocks.createAdminSupabaseClient,
  createServerSupabaseClient: mocks.createServerSupabaseClient,
}))

import { DELETE } from '@/app/api/businesses/[businessId]/privacy/route'
import { POST as restorePOST } from '@/app/api/businesses/[businessId]/privacy/restore/route'

const BUSINESS_ID = 'business-a'

function routeContext(businessId = BUSINESS_ID) {
  return { params: Promise.resolve({ businessId }) }
}

function makeAdminClient() {
  const queries: Array<{ table: string; filters: Record<string, unknown> }> = []
  return {
    queries,
    client: {
      from(table: string) {
        const query = { table, filters: {} as Record<string, unknown> }
        queries.push(query)
        const builder = {
          select: () => builder,
          eq(column: string, value: unknown) {
            query.filters[column] = value
            return builder
          },
          maybeSingle: async () => table === 'business_members' ? mocks.membership : mocks.business,
        }
        return builder
      },
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.requireBusinessAccess.mockResolvedValue({
    userId: 'owner-a',
    userEmail: 'owner@example.test',
    role: 'owner',
  })
  mocks.getCurrentUser.mockResolvedValue({ id: 'owner-a', email: 'owner@example.test' })
  mocks.membership = { data: { id: 'member-a' }, error: null }
  mocks.business = { data: { id: BUSINESS_ID, deleted_at: '2026-01-01T00:00:00.000Z' }, error: null }
  mocks.createServerSupabaseClient.mockResolvedValue({ rpc: mocks.rpc })
  const admin = makeAdminClient()
  mocks.createAdminSupabaseClient.mockReturnValue(admin.client)
})

describe('business reversible soft deletion', () => {
  it('lets only an owner invoke the soft-delete RPC', async () => {
    mocks.rpc.mockResolvedValue({ data: '2026-12-09T12:00:00.000Z', error: null })
    const response = await DELETE(
      new Request('https://qotan.example/api/businesses/business-a/privacy', { method: 'DELETE' }),
      routeContext(),
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      ok: true,
      data: { businessId: BUSINESS_ID, deletedAt: '2026-12-09T12:00:00.000Z' },
    })
    expect(mocks.rpc).toHaveBeenCalledWith('soft_delete_business', { p_business_id: BUSINESS_ID })
  })

  it('rejects non-owner members without mutating the workspace', async () => {
    mocks.requireBusinessAccess.mockResolvedValue({
      userId: 'staff-a',
      userEmail: 'staff@example.test',
      role: 'staff',
    })

    const response = await DELETE(
      new Request('https://qotan.example/api/businesses/business-a/privacy', { method: 'DELETE' }),
      routeContext(),
    )

    expect(response.status).toBe(403)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('restores a tombstoned workspace only for its active owner', async () => {
    mocks.rpc.mockResolvedValue({ data: '2026-12-09T12:01:00.000Z', error: null })
    const response = await restorePOST(
      new Request('https://qotan.example/api/businesses/business-a/privacy/restore', { method: 'POST' }),
      routeContext(),
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      ok: true,
      data: { businessId: BUSINESS_ID, restoredAt: '2026-12-09T12:01:00.000Z' },
    })
    expect(mocks.rpc).toHaveBeenCalledWith('restore_business', { p_business_id: BUSINESS_ID })
  })

  it('does not allow a member or a live workspace to use restore', async () => {
    mocks.membership = { data: null, error: null }
    const forbidden = await restorePOST(
      new Request('https://qotan.example/api/businesses/business-a/privacy/restore', { method: 'POST' }),
      routeContext(),
    )
    expect(forbidden.status).toBe(403)
    expect(mocks.rpc).not.toHaveBeenCalled()

    mocks.membership = { data: { id: 'member-a' }, error: null }
    mocks.business = { data: { id: BUSINESS_ID, deleted_at: null }, error: null }
    const conflict = await restorePOST(
      new Request('https://qotan.example/api/businesses/business-a/privacy/restore', { method: 'POST' }),
      routeContext(),
    )
    expect(conflict.status).toBe(409)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
})
