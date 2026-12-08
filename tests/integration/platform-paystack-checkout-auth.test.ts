import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'

const mocks = vi.hoisted(() => ({
  requireBusinessManagerAccess: vi.fn(),
  createAdminSupabaseClient: vi.fn(),
  getPlatformPaystackConfig: vi.fn(),
  createCheckoutSession: vi.fn(),
}))

vi.mock('@/lib/auth/route-protection', () => ({
  requireBusinessManagerAccess: mocks.requireBusinessManagerAccess,
}))

vi.mock('@/lib/auth/supabase-server', () => ({
  createAdminSupabaseClient: mocks.createAdminSupabaseClient,
}))

vi.mock('@/lib/payments/platform', () => ({
  getPlatformPaystackConfig: mocks.getPlatformPaystackConfig,
  createCheckoutSession: mocks.createCheckoutSession,
}))

import { POST } from '@/app/api/platform/paystack/checkout/route'

describe('platform Paystack checkout authorization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects a non-manager business member before creating a service-role client', async () => {
    mocks.requireBusinessManagerAccess.mockResolvedValue(
      NextResponse.json({ error: 'Manager access required' }, { status: 403 }),
    )

    const response = await POST(new Request('https://qotan.example.com/api/platform/paystack/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        businessId: 'business-a',
        planCode: 'growth',
        successUrl: 'https://qotan.example.com/billing/success',
        cancelUrl: 'https://qotan.example.com/billing/cancel',
      }),
    }))

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'Manager access required' })
    expect(mocks.requireBusinessManagerAccess).toHaveBeenCalledWith('business-a')
    expect(mocks.createAdminSupabaseClient).not.toHaveBeenCalled()
    expect(mocks.getPlatformPaystackConfig).not.toHaveBeenCalled()
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled()
  })
})
