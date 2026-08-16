import { describe, expect, it, vi } from 'vitest'

const { mockDisconnect, mockHealthCheck } = vi.hoisted(() => ({
  mockDisconnect: vi.fn(async () => ({ id: 'conn-1', status: 'disconnected' })),
  mockHealthCheck: vi.fn(async () => ({ healthStatus: 'healthy' })),
}))

vi.mock('@/lib/auth/supabase-server', () => ({
  createAdminSupabaseClient: () => ({}),
  createServerSupabaseClient: () => ({}),
}))
vi.mock('@/lib/auth/route-protection', () => ({
  requireBusinessManagerAccess: async () => ({ userId: 'user-1', userEmail: 'owner@qotan.example', role: 'owner' }),
  isProtectedContext: () => true,
}))
vi.mock('@/lib/channels/lifecycle', () => ({
  disconnectChannelConnection: mockDisconnect,
}))
vi.mock('@/lib/channels/health', () => ({
  runConnectionHealthCheck: mockHealthCheck,
}))

import { POST as healthCheckPOST } from '@/app/api/business/channels/[id]/health-check/route'
import { POST as disconnectPOST } from '@/app/api/business/channels/[id]/disconnect/route'

describe('POST /api/business/channels/[id]/disconnect', () => {
  it('requires businessId', async () => {
    const response = await disconnectPOST(
      new Request('https://qotan.example.com/api/business/channels/conn-1/disconnect'),
      { params: Promise.resolve({ id: 'conn-1' }) },
    )
    expect(response.status).toBe(400)
    expect(mockDisconnect).not.toHaveBeenCalled()
  })

  it('disconnects and returns the updated connection', async () => {
    const response = await disconnectPOST(
      new Request('https://qotan.example.com/api/business/channels/conn-1/disconnect?businessId=b-1'),
      { params: Promise.resolve({ id: 'conn-1' }) },
    )
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.data.status).toBe('disconnected')
    expect(mockDisconnect).toHaveBeenCalledWith({}, {}, 'b-1', 'conn-1', 'user-1')
  })
})

describe('POST /api/business/channels/[id]/health-check', () => {
  it('requires businessId', async () => {
    const response = await healthCheckPOST(
      new Request('https://qotan.example.com/api/business/channels/conn-1/health-check'),
      { params: Promise.resolve({ id: 'conn-1' }) },
    )
    expect(response.status).toBe(400)
    expect(mockHealthCheck).not.toHaveBeenCalled()
  })

  it('runs a health check and returns the health status', async () => {
    const response = await healthCheckPOST(
      new Request('https://qotan.example.com/api/business/channels/conn-1/health-check?businessId=b-1'),
      { params: Promise.resolve({ id: 'conn-1' }) },
    )
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.data.healthStatus).toBe('healthy')
    expect(mockHealthCheck).toHaveBeenCalledWith({}, {}, 'b-1', 'conn-1', 'user-1')
  })
})
