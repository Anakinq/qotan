import { afterEach, describe, expect, it, vi } from 'vitest'

const { mockRunHourlyBriefingCron } = vi.hoisted(() => ({
  mockRunHourlyBriefingCron: vi.fn(async () => undefined),
}))

vi.mock('@/lib/briefing', () => ({
  runHourlyBriefingCron: mockRunHourlyBriefingCron,
}))

import { GET, POST } from '@/app/api/cron/briefing/route'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe('briefing cron route', () => {
  it('accepts Vercel Cron GET requests with a valid Bearer secret', async () => {
    vi.stubEnv('CRON_BRIEFING_SECRET', 'briefing-secret')

    const response = await GET(new Request('https://qotan.example.com/api/cron/briefing', {
      headers: { authorization: 'Bearer briefing-secret' },
    }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(mockRunHourlyBriefingCron).toHaveBeenCalledOnce()
  })

  it('rejects unauthenticated requests without running the job', async () => {
    vi.stubEnv('CRON_BRIEFING_SECRET', 'briefing-secret')

    const response = await GET(new Request('https://qotan.example.com/api/cron/briefing'))

    expect(response.status).toBe(401)
    expect(mockRunHourlyBriefingCron).not.toHaveBeenCalled()
  })

  it('keeps the existing POST method available', async () => {
    vi.stubEnv('CRON_BRIEFING_SECRET', 'briefing-secret')

    const response = await POST(new Request('https://qotan.example.com/api/cron/briefing', {
      method: 'POST',
      headers: { 'x-qotan-cron-secret': 'briefing-secret' },
    }))

    expect(response.status).toBe(200)
  })
})
