/* eslint-disable no-undef */

import { afterEach, describe, expect, it, vi } from 'vitest'

const { mockFindPending, mockProcessAi, mockProcessOutbound, mockRegisterAdapters } = vi.hoisted(() => ({
  mockFindPending: vi.fn(async (): Promise<string[]> => []),
  mockProcessAi: vi.fn(async (): Promise<Array<{ id: string }>> => []),
  mockProcessOutbound: vi.fn(async (): Promise<Array<{ id: string }>> => []),
  mockRegisterAdapters: vi.fn(() => {}),
}))

vi.mock('@/lib/channels/cron', () => ({
  findPendingChannelBusinesses: mockFindPending,
}))
vi.mock('@/lib/channels/ai/bridge', () => ({
  processPendingChannelMessages: mockProcessAi,
}))
vi.mock('@/lib/channels/outbound/bridge', () => ({
  processPendingChannelOutbound: mockProcessOutbound,
}))
vi.mock('@/lib/channels/providers', () => ({
  registerConcreteChannelAdapters: mockRegisterAdapters,
}))

vi.mock('@/lib/auth/supabase-server', () => ({
  createAdminSupabaseClient: () => ({ admin: true }),
  getCurrentUser: vi.fn(),
}))

vi.mock('@/lib/auth/route-protection', () => ({
  requireBusinessAccess: async () => ({ userId: 'user-1', userEmail: 'owner@qotan.example', role: 'owner' }),
  isProtectedContext: () => true,
}))

import { GET, POST } from '@/app/api/webhooks/[channel]/route'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe('webhook route auth guard', () => {
  const mockUser = { id: 'user-1', email: 'test@test.com' }

  beforeEach(() => {
    ;(requireBusinessAccess as any).mockResolvedValueOnce({ userId: mockUser.id, userEmail: mockUser.email, businessId: 'business-b-id', role: 'admin' })
    ;(requireBusinessAccess as any).mockResolvedValueOnce({ userId: mockUser.id, userEmail: mockUser.email, businessId: 'business-a-id', role: 'admin' })
  })

  it('returns 403 when a user from business B calls with business A\'s businessId', async () => {
    ;(requireBusinessAccess as any).mockResolvedValueOnce({
      userId: mockUser.id,
      userEmail: mockUser.email,
      businessId: 'business-b-id',
      role: 'admin',
    })

    const request = new Request('https://qotan.example.com/api/webhooks/telegram?businessId=business-a-id', {
      headers: {},
    })

    const response = await GET(request)
    expect(response.status).toBe(403)
  })

  it('returns 403 when a user from business B calls POST with business A\'s businessId', async () => {
    ;(requireBusinessAccess as any).mockResolvedValueOnce({
      userId: mockUser.id,
      userEmail: mockUser.email,
      businessId: 'business-b-id',
      role: 'admin',
    })

    const request = new Request('https://qotan.example.com/api/webhooks/telegram?businessId=business-a-id', {
      method: 'POST',
      headers: {},
    })

    const response = await POST(request)
    expect(response.status).toBe(403)
  })

  it('allows access when user is from the same business as the businessId in the request', async () => {
    ;(requireBusinessAccess as any).mockResolvedValueOnce({
      userId: mockUser.id,
      userEmail: mockUser.email,
      businessId: 'business-a-id',
      role: 'admin',
    })

    const request = new Request('https://qotan.example.com/api/webhooks/telegram?businessId=business-a-id', {
      headers: {},
    })

    const response = await GET(request)
    expect(response.status).toBe(200)
  })

  it('returns 401 when requireBusinessAccess fails', async () => {
    ;(requireBusinessAccess as any).mockRejectedValueOnce(new Error('Unauthorized'))

    const request = new Request('https://qotan.example.com/api/webhooks/telegram?businessId=business-a-id', {
      headers: {},
    })

    const response = await GET(request)
    expect(response.status).toBe(401)
  })

  afterEach(() => {
    vi.clearAllMocks()
  })
})