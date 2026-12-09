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
}))

import { constantTimeEqual } from '@/lib/cron/auth'
import { GET } from '@/app/api/cron/channels/route'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe('cron sweep auth', () => {
  it('compares secrets in constant time and only accepts exact matches', () => {
    expect(constantTimeEqual('cron-secret', 'cron-secret')).toBe(true)
    expect(constantTimeEqual('cron-secret', 'cron-secref')).toBe(false)
    expect(constantTimeEqual('', '')).toBe(false)
    expect(constantTimeEqual(null, 'cron-secret')).toBe(false)
    expect(constantTimeEqual('cron-secret', undefined)).toBe(false)
    expect(constantTimeEqual(null, undefined)).toBe(false)
  })

  it('returns 401 when the secret is not configured', async () => {
    vi.stubEnv('CRON_CHANNELS_SECRET', '')
    const request = new Request('https://qotan.example.com/api/cron/channels', {
      headers: { 'x-qotan-cron-secret': 'anything' },
    })
    const response = await GET(request)
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'Unauthorized' })
    expect(mockFindPending).not.toHaveBeenCalled()
  })

  it('returns 401 on a wrong or missing header value', async () => {
    vi.stubEnv('CRON_CHANNELS_SECRET', 'correct-horse-battery-staple')
    const wrong = await GET(
      new Request('https://qotan.example.com/api/cron/channels', {
        headers: { 'x-qotan-cron-secret': 'not-the-secret' },
      }),
    )
    expect(wrong.status).toBe(401)

    const missing = await GET(new Request('https://qotan.example.com/api/cron/channels'))
    expect(missing.status).toBe(401)
    expect(mockFindPending).not.toHaveBeenCalled()
  })

  it('drains every business with pending work when authenticated', async () => {
    vi.stubEnv('CRON_CHANNELS_SECRET', 'correct-horse-battery-staple')
    mockFindPending.mockResolvedValueOnce(['b-1', 'b-2'])
    mockProcessAi.mockResolvedValueOnce([{ id: 'm1' }, { id: 'm2' }]).mockResolvedValueOnce([{ id: 'm3' }])
    mockProcessOutbound.mockResolvedValueOnce([{ id: 'o1' }]).mockResolvedValueOnce([{ id: 'o2' }, { id: 'o3' }])

    const response = await GET(
      new Request('https://qotan.example.com/api/cron/channels', {
        headers: { 'x-qotan-cron-secret': 'correct-horse-battery-staple' },
      }),
    )

    expect(response.status).toBe(200)
    const payload = await response.json()
    expect(payload.ok).toBe(true)
    expect(payload.data).toMatchObject({ businesses: 2, aiProcessed: 3, outboundProcessed: 3 })
    expect(mockRegisterAdapters).toHaveBeenCalledTimes(1)
    expect(mockProcessAi).toHaveBeenCalledWith({ admin: true }, 'b-1', { limit: 5 })
    expect(mockProcessAi).toHaveBeenCalledWith({ admin: true }, 'b-2', { limit: 5 })
    expect(mockProcessOutbound).toHaveBeenCalledWith({ admin: true }, 'b-1', { limit: 5 })
    expect(mockProcessOutbound).toHaveBeenCalledWith({ admin: true }, 'b-2', { limit: 5 })
  })
})
