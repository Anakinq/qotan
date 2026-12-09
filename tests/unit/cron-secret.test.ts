import { describe, expect, it, vi } from 'vitest'

import { constantTimeEqual, requireCronSecret } from '@/lib/cron/auth'
import {
  matchesAnySecret,
  readProvidedCronSecret,
  secretsMatch,
} from '@/lib/cron/secret'

describe('cron secret helpers', () => {
  it('constantTimeEqual accepts only exact non-empty matches', () => {
    expect(constantTimeEqual('cron-secret', 'cron-secret')).toBe(true)
    expect(constantTimeEqual('cron-secret', 'cron-secref')).toBe(false)
    expect(constantTimeEqual('', '')).toBe(false)
    expect(constantTimeEqual(null, 'cron-secret')).toBe(false)
    expect(constantTimeEqual('cron-secret', undefined)).toBe(false)
    expect(constantTimeEqual(null, undefined)).toBe(false)
  })

  it('secretsMatch is a constant-time comparison with the same semantics', async () => {
    await expect(secretsMatch('abc', 'abc')).resolves.toBe(true)
    await expect(secretsMatch('abc', 'abd')).resolves.toBe(false)
    await expect(secretsMatch('abc', 'abcd')).resolves.toBe(false)
  })

  it('readProvidedCronSecret prefers the header and falls back to Bearer', () => {
    const header = new Request('https://qotan.example.com/api/cron/channels', {
      headers: { 'x-qotan-cron-secret': 'header-secret' },
    })
    expect(readProvidedCronSecret(header)).toBe('header-secret')

    const bearer = new Request('https://qotan.example.com/api/cron/channels', {
      headers: { authorization: 'Bearer bearer-secret' },
    })
    expect(readProvidedCronSecret(bearer)).toBe('bearer-secret')

    const none = new Request('https://qotan.example.com/api/cron/channels')
    expect(readProvidedCronSecret(none)).toBeNull()

    const emptyBearer = new Request('https://qotan.example.com/api/cron/channels', {
      headers: { authorization: 'Bearer ' },
    })
    expect(readProvidedCronSecret(emptyBearer)).toBeNull()
  })

  it('matchesAnySecret matches any candidate and fails closed', async () => {
    await expect(matchesAnySecret('b', ['a', 'b', 'c'])).resolves.toBe(true)
    await expect(matchesAnySecret('z', ['a', 'b', 'c'])).resolves.toBe(false)
    await expect(matchesAnySecret(null, ['a'])).resolves.toBe(false)
    await expect(matchesAnySecret('a', [])).resolves.toBe(false)
    await expect(matchesAnySecret('a', [undefined, ''])).resolves.toBe(false)
  })
})

describe('requireCronSecret', () => {
  it('returns null when the route secret matches', () => {
    vi.stubEnv('CRON_TEST_SECRET', 'route-secret')
    const request = new Request('https://qotan.example.com/api/cron/x', {
      headers: { 'x-qotan-cron-secret': 'route-secret' },
    })
    expect(requireCronSecret(request, 'CRON_TEST_SECRET')).toBeNull()
    vi.unstubAllEnvs()
  })

  it('returns a 401 response when missing, wrong, or unconfigured', async () => {
    vi.stubEnv('CRON_TEST_SECRET', 'route-secret')

    const wrong = requireCronSecret(
      new Request('https://qotan.example.com/api/cron/x', {
        headers: { 'x-qotan-cron-secret': 'nope' },
      }),
      'CRON_TEST_SECRET',
    )
    expect(wrong?.status).toBe(401)
    expect(await wrong?.json()).toEqual({ error: 'Unauthorized' })

    const missing = requireCronSecret(
      new Request('https://qotan.example.com/api/cron/x'),
      'CRON_TEST_SECRET',
    )
    expect(missing?.status).toBe(401)

    const unconfigured = requireCronSecret(
      new Request('https://qotan.example.com/api/cron/x', {
        headers: { 'x-qotan-cron-secret': 'anything' },
      }),
      'CRON_DOES_NOT_EXIST',
    )
    expect(unconfigured?.status).toBe(401)
    vi.unstubAllEnvs()
  })
})
