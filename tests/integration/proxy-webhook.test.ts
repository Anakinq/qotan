import { afterEach, describe, expect, it, vi } from 'vitest'

import { proxy } from '@/proxy'
import { NextRequest } from 'next/server'

/**
 * Phase 4.4E fix regression: provider webhooks (/api/webhooks/{channel}) must
 * be reachable WITHOUT a browser session. Telegram/Meta sign each delivery and
 * the route handler verifies the signature server-side (fail closed), so the
 * middleware must never 401 them.
 *
 * Simulates an unauthenticated request: supabase.auth.getUser() performs a
 * fetch against {SUPABASE_URL}/auth/v1/user; we stub it to answer 401 so the
 * middleware's optimistic check fails for everything except the public list.
 */
function stubUnauthenticatedGoTrue() {
  const fn = vi.fn(
    async () =>
      new Response(JSON.stringify({ code: 401, message: 'token is expired' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
  )
  vi.stubGlobal('fetch', fn)
  return fn
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('proxy webhook bypass', () => {
  it('lets /api/webhooks/{channel} through without authentication', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abcdefghijklmnop.supabase.co')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.fake')
    const fetchFn = stubUnauthenticatedGoTrue()

    for (const path of ['/api/webhooks/telegram', '/api/webhooks/whatsapp', '/api/webhooks/paystack', '/api/webhooks']) {
      const request = new NextRequest(`https://qotan.example.com${path}`)
      const response = await proxy(request)
      expect(response.status, path).toBe(200)
      expect(response.ok, path).toBe(true)
    }
    // The webhook bypass short-circuits BEFORE the auth check, so no GoTrue
    // call should ever be made for these paths.
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('still 401s other /api/* routes when unauthenticated', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abcdefghijklmnop.supabase.co')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.fake')
    stubUnauthenticatedGoTrue()

    const request = new NextRequest('https://qotan.example.com/api/business/channels?businessId=x')
    const response = await proxy(request)
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'Unauthorized' })
  })

  it('keeps the existing public API routes public', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abcdefghijklmnop.supabase.co')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.fake')
    const fetchFn = stubUnauthenticatedGoTrue()

    for (const path of ['/api/health', '/api/auth/login', '/api/auth/signup']) {
      const response = await proxy(new NextRequest(`https://qotan.example.com${path}`))
      expect(response.status, path).toBe(200)
      expect(response.ok, path).toBe(true)
    }
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('still blocks authenticated-only pages by redirecting to login', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abcdefghijklmnop.supabase.co')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.fake')
    stubUnauthenticatedGoTrue()

    const response = await proxy(new NextRequest('https://qotan.example.com/dashboard'))
    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toContain('/auth/login')
  })
})
