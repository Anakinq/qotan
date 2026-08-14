import { describe, it, expect, vi, beforeEach } from 'vitest'

import { requireAuth, requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'

const { getCurrentUser, getUserBusinessMembership } = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  getUserBusinessMembership: vi.fn(),
}))

vi.mock('@/lib/auth/supabase-server', () => ({
  getCurrentUser,
}))

vi.mock('@/lib/auth/tenant', () => ({
  getUserBusinessMembership,
}))

describe('route protection', () => {
  beforeEach(() => {
    getCurrentUser.mockReset()
    getUserBusinessMembership.mockReset()
  })

  it('requireAuth returns a context for an authenticated user', async () => {
    getCurrentUser.mockResolvedValue({ id: 'user-1', email: 'owner@qotan.app' })

    const result = await requireAuth()

    expect(isProtectedContext(result)).toBe(true)
    if (isProtectedContext(result)) {
      expect(result.userId).toBe('user-1')
      expect(result.userEmail).toBe('owner@qotan.app')
    }
  })

  it('requireAuth returns 401 when there is no user', async () => {
    getCurrentUser.mockResolvedValue(null)

    const result = await requireAuth()

    expect(result).toBeInstanceOf(Response)
    expect((result as Response).status).toBe(401)
  })

  it('requireBusinessAccess returns the role for a member', async () => {
    getCurrentUser.mockResolvedValue({ id: 'user-1', email: 'owner@qotan.app' })
    getUserBusinessMembership.mockResolvedValue({ id: 'member-1', role: 'admin' })

    const result = await requireBusinessAccess('business-1')

    expect(isProtectedContext(result)).toBe(true)
    if (isProtectedContext(result)) {
      expect(result.businessId).toBe('business-1')
      expect(result.role).toBe('admin')
    }
  })

  it('requireBusinessAccess returns 403 for a non-member', async () => {
    getCurrentUser.mockResolvedValue({ id: 'user-1', email: 'owner@qotan.app' })
    getUserBusinessMembership.mockResolvedValue(null)

    const result = await requireBusinessAccess('business-2')

    expect(result).toBeInstanceOf(Response)
    expect((result as Response).status).toBe(403)
  })

  it('requireBusinessAccess returns 401 when unauthenticated', async () => {
    getCurrentUser.mockResolvedValue(null)

    const result = await requireBusinessAccess('business-1')

    expect(result).toBeInstanceOf(Response)
    expect((result as Response).status).toBe(401)
  })
})
