import { describe, it, expect } from 'vitest'

import { slugify, uniqueBusinessSlug } from '@/lib/slug'

describe('slugify', () => {
  it('lowercases and hyphenates names', () => {
    expect(slugify('Zuma Collections')).toBe('zuma-collections')
  })

  it('strips non-alphanumeric characters and trims', () => {
    expect(slugify("  Sarah's Shop! ")).toBe('sarah-s-shop')
  })

  it('collapses runs of separators', () => {
    expect(slugify('A  --  B')).toBe('a-b')
  })

  it('falls back to a base for empty input', () => {
    expect(slugify('???' )).toBe('business')
    expect(slugify('')).toBe('business')
  })

  it('caps the slug length at 80', () => {
    expect(slugify('a'.repeat(120))).toHaveLength(80)
  })
})

describe('uniqueBusinessSlug', () => {
  it('returns the base slug when it is available', async () => {
    const supabase = mockSupabase(new Set())

    const slug = await uniqueBusinessSlug('Zuma Collections', supabase)

    expect(slug).toBe('zuma-collections')
  })

  it('appends a numeric suffix when the slug is taken', async () => {
    const supabase = mockSupabase(new Set(['zuma-collections', 'zuma-collections-2']))

    const slug = await uniqueBusinessSlug('Zuma Collections', supabase)

    expect(slug).toBe('zuma-collections-3')
  })
})

function mockSupabase(taken: Set<string>) {
  return {
    from: () => ({
      select: () => ({
        eq: (_column: string, value: string) => ({
          maybeSingle: async () => ({
            data: taken.has(value) ? { slug: value } : null,
            error: null,
          }),
        }),
      }),
    }),
  } as never
}
