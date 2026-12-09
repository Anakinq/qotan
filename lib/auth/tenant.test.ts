import { describe, it, expect, vi, beforeEach } from 'vitest'

import { ensureBusinessAccess } from '@/lib/auth/tenant'

const { membershipResult, businessResult } = vi.hoisted(() => ({
  membershipResult: vi.fn<(column: string, value: string) => Promise<{ data: unknown; error: unknown }>>(),
  businessResult: vi.fn<() => Promise<{ data: unknown; error: unknown }>>(),
}))

vi.mock('@/lib/auth/supabase-server', () => ({
  createAdminSupabaseClient: () => ({
    from: (table: string) => {
      const filters: Array<[string, string]> = []
      const chain = {
        select: () => chain,
        eq: (column: string, value: string) => {
          filters.push([column, value])
          return chain
        },
        is: () => chain,
        maybeSingle: async () => table === 'business_members'
          ? membershipResult(...(filters.slice(-1)[0] ?? ['', '']))
          : businessResult(),
      }
      return chain
    },
  }),
}))

describe('tenant auth helpers', () => {
  beforeEach(() => {
    membershipResult.mockReset()
    businessResult.mockReset()
    businessResult.mockResolvedValue({ data: { id: 'business-1' }, error: null })
  })

  it('allows access for a valid business member', async () => {
    membershipResult.mockResolvedValue({
      data: { id: 'member-1', role: 'owner', user_id: 'user-1', business_id: 'business-1' },
      error: null,
    })

    const result = await ensureBusinessAccess('user-1', 'business-1', ['owner', 'admin'])
    expect(result?.role).toBe('owner')
  })

  it('rejects a user who is not a member of the business', async () => {
    membershipResult.mockResolvedValue({ data: null, error: null })

    await expect(ensureBusinessAccess('user-1', 'business-2')).rejects.toThrow('Business access denied')
  })

  it('rejects a member whose role is insufficient', async () => {
    membershipResult.mockResolvedValue({
      data: { id: 'member-1', role: 'staff', user_id: 'user-1', business_id: 'business-1' },
      error: null,
    })

    await expect(ensureBusinessAccess('user-1', 'business-1', ['owner', 'admin'])).rejects.toThrow('Insufficient business permissions')
  })

  it('rejects a staff member who tries to act as an owner', async () => {
    membershipResult.mockResolvedValue({
      data: { id: 'member-1', role: 'staff', user_id: 'user-1', business_id: 'business-1' },
      error: null,
    })

    await expect(ensureBusinessAccess('user-1', 'business-1', ['owner'])).rejects.toThrow('Insufficient business permissions')
  })

  it('rejects access when the business has a deletion tombstone', async () => {
    membershipResult.mockResolvedValue({
      data: { id: 'member-1', role: 'owner', user_id: 'user-1', business_id: 'business-1', status: 'active' },
      error: null,
    })
    businessResult.mockResolvedValue({ data: null, error: null })

    await expect(ensureBusinessAccess('user-1', 'business-1')).rejects.toThrow('Business access denied')
  })
})
