import { afterEach, describe, expect, it, vi } from 'vitest'

import { NextRequest } from 'next/server'

import { proxy } from '@/proxy'

/**
 * Scheduler routes (/api/cron/*) are invoked by an external scheduler with no
 * session cookie. They must be reachable ONLY when the request carries a secret
 * matching a configured per-route cron secret, and must never fall through to
 * the browser-session auth check.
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

const CRON_PATHS = [
  '/api/cron/channels',
  '/api/cron/automations',
  '/api/cron/marketing',
  '/api/cron/audit-cleanup',
]

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('proxy cron bypass', () => {
  it('lets /api/cron/* through when a configured cron secret matches the header', async () => {
    vi.stubEnv('CRON_CHANNELS_SECRET', 'channels-secret')
    vi.stubEnv('CRON_AUTOMATIONS_SECRET', 'automations-secret')
    const fetchFn = stubUnauthenticatedGoTrue()

    for (const path of CRON_PATHS) {
      const request = new NextRequest(`https://qotan.example.com${path}`, {
        headers: { 'x-qotan-cron-secret': 'channels-secret' },
      })
      const response = await proxy(request)
      expect(response.status, path).toBe(200)
      expect(response.ok, path).toBe(true)
    }
    // The cron bypass short-circuits BEFORE the session check.
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('accepts an Authorization: Bearer secret (what Vercel Cron sends)', async () => {
    vi.stubEnv('CRON_MARKETING_SECRET', 'marketing-secret')
    stubUnauthenticatedGoTrue()

    const request = new NextRequest('https://qotan.example.com/api/cron/marketing', {
      headers: { authorization: 'Bearer marketing-secret' },
    })
    const response = await proxy(request)
    expect(response.status).toBe(200)
  })

  it('returns 401 for a missing, wrong, or unconfigured secret', async () => {
    vi.stubEnv('CRON_CHANNELS_SECRET', 'channels-secret')
    vi.stubEnv('CRON_AUTOMATIONS_SECRET', '')
    stubUnauthenticatedGoTrue()

    const missing = await proxy(new NextRequest('https://qotan.example.com/api/cron/channels'))
    expect(missing.status).toBe(401)

    const wrong = await proxy(
      new NextRequest('https://qotan.example.com/api/cron/channels', {
        headers: { 'x-qotan-cron-secret': 'not-the-secret' },
      }),
    )
    expect(wrong.status).toBe(401)
    expect(await wrong.json()).toEqual({ error: 'Unauthorized' })

    // The proxy only checks that *some* configured secret matched; the route
    // re-validates its own secret (see requireCronSecret tests). A secret that
    // matches none of the configured values is rejected here.
    const noMatch = await proxy(
      new NextRequest('https://qotan.example.com/api/cron/automations', {
        headers: { 'x-qotan-cron-secret': 'unknown-secret' },
      }),
    )
    expect(noMatch.status).toBe(401)
  })

  it('fails closed when no cron secrets are configured at all', async () => {
    stubUnauthenticatedGoTrue()

    const response = await proxy(
      new NextRequest('https://qotan.example.com/api/cron/channels', {
        headers: { 'x-qotan-cron-secret': 'anything' },
      }),
    )
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'Unauthorized' })
  })
})
