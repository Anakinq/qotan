import { afterEach, describe, expect, it, vi } from 'vitest'

import { buildSecurityHeaders } from '../../next.config.mjs'

function headerMap() {
  return Object.fromEntries(buildSecurityHeaders().map((h) => [h.key, h.value]))
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('security headers', () => {
  it('emits all six required headers', () => {
    const map = headerMap()
    expect(Object.keys(map).sort()).toEqual(
      [
        'Content-Security-Policy',
        'Permissions-Policy',
        'Referrer-Policy',
        'Strict-Transport-Security',
        'X-Content-Type-Options',
        'X-Frame-Options',
      ].sort(),
    )
    expect(map['Strict-Transport-Security']).toContain('max-age=63072000')
    expect(map['X-Frame-Options']).toBe('SAMEORIGIN')
    expect(map['X-Content-Type-Options']).toBe('nosniff')
    expect(map['Referrer-Policy']).toBe('strict-origin-when-cross-origin')
    expect(map['Permissions-Policy']).toContain('geolocation=()')
  })

  it('locks down framing/objects and requires same-origin defaults', () => {
    const csp = headerMap()['Content-Security-Policy']
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("base-uri 'self'")
    expect(csp).toContain("form-action 'self'")
  })

  it('allows Supabase, Vercel Analytics, and self over the right directives', () => {
    const csp = headerMap()['Content-Security-Policy']
    expect(csp).toContain("script-src 'self' 'unsafe-inline'")
    expect(csp).toContain('https://va.vercel-scripts.com')
    expect(csp).toContain('https://*.supabase.co')
    expect(csp).toContain('wss://*.supabase.co')
    expect(csp).toContain("style-src 'self' 'unsafe-inline'")
  })

  it('adds unsafe-eval only in development', () => {
    vi.stubEnv('NODE_ENV', 'development')
    expect(headerMap()['Content-Security-Policy']).toContain("'unsafe-eval'")
  })

  it('adds upgrade-insecure-requests only outside development', () => {
    vi.stubEnv('NODE_ENV', 'production')
    expect(headerMap()['Content-Security-Policy']).toContain('upgrade-insecure-requests')

    vi.stubEnv('NODE_ENV', 'development')
    expect(headerMap()['Content-Security-Policy']).not.toContain('upgrade-insecure-requests')
  })

  it('derives the configured Supabase origin and ignores placeholders', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abcd1234.supabase.co')
    let csp = headerMap()['Content-Security-Policy']
    expect(csp).toContain('https://abcd1234.supabase.co')
    expect(csp).toContain('wss://abcd1234.supabase.co')

    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://your-project.supabase.co')
    csp = headerMap()['Content-Security-Policy']
    expect(csp).not.toContain('https://your-project.supabase.co')
  })
})
