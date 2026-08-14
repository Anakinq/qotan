import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Convert an arbitrary name into a URL-safe slug. Empty results fall back
 * to a generic base so the caller always has something to work with.
 */
export function slugify(input: string): string {
  const slug = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)

  return slug || 'business'
}

/**
 * Generate a unique slug for a business by appending an incrementing suffix
 * until no existing row uses it. The uniqueness check is not atomic, but
 * signup/business-creation is low-concurrency; a unique-constraint retry
 * path is added by the callers if needed.
 */
export async function uniqueBusinessSlug(name: string, supabase: SupabaseClient): Promise<string> {
  const base = slugify(name)
  let slug = base
  let attempt = 2

  for (;;) {
    const { data, error } = await supabase
      .from('businesses')
      .select('slug')
      .eq('slug', slug)
      .maybeSingle()

    if (error) {
      throw error
    }

    if (!data) {
      return slug
    }

    slug = `${base}-${attempt}`
    attempt += 1
  }
}
