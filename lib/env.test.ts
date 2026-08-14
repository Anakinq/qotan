import { afterEach, describe, expect, it, vi } from 'vitest'

import { getPublicSupabaseConfig, getServerSupabaseConfig } from '@/lib/env'

const realUrl = 'https://kimmhhjbcvjsfdfinkzn.supabase.co'
const realAnonKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const realServiceRoleKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('getPublicSupabaseConfig', () => {
  it('throws a generic error when values are missing', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '')
    expect(() => getPublicSupabaseConfig()).toThrow('NEXT_PUBLIC_SUPABASE_URL is not configured correctly.')
  })

  it('rejects placeholder values without echoing them', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://your-project.supabase.co')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'your-anon-key')
    expect(() => getPublicSupabaseConfig()).toThrow(/not configured correctly/)
    expect(() => getPublicSupabaseConfig()).not.toThrow(/your-project|your-anon-key/)
  })

  it('rejects non-URL values', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'not-a-url')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', realAnonKey)
    expect(() => getPublicSupabaseConfig()).toThrow('NEXT_PUBLIC_SUPABASE_URL is not configured correctly.')
  })

  it('returns valid values', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', realUrl)
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', realAnonKey)
    expect(getPublicSupabaseConfig()).toEqual({ url: realUrl, anonKey: realAnonKey })
  })
})

describe('getServerSupabaseConfig', () => {
  it('rejects placeholder values without echoing them', () => {
    vi.stubEnv('SUPABASE_URL', 'https://your-project.supabase.co')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'your-service-role-key')
    expect(() => getServerSupabaseConfig()).toThrow(/not configured correctly/)
    expect(() => getServerSupabaseConfig()).not.toThrow(/your-project|your-service-role-key/)
  })

  it('returns valid values', () => {
    vi.stubEnv('SUPABASE_URL', realUrl)
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', realServiceRoleKey)
    expect(getServerSupabaseConfig()).toEqual({ url: realUrl, serviceRoleKey: realServiceRoleKey })
  })
})
