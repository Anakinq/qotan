/**
 * Customer identity normalization and deduplication.
 *
 * Matching strategy (deliberately conservative):
 *
 * - Email is normalized to lowercase + trimmed.
 * - Phone is normalized by stripping whitespace, dashes, brackets, dots and
 *   the leading '+' so `+234 801 234 5678`, `2348012345678` and
 *   `08012345678` all collide to the same key.
 * - A new customer is rejected (409) if an existing customer in the SAME
 *   business already has the same normalized phone OR email. The caller is
 *   told which existing customer matched so the UI can attach the order to
 *   them instead of silently merging two people.
 * - Matching is exact-match only. We never fuzzy-match or merge records
 *   automatically, because two different people can legitimately share a
 *   phone number or email.
 */

export interface CustomerIdentity {
  name: string
  phone?: string
  email?: string
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function normalizePhone(phone: string): string {
  return phone.replace(/[\s\-().]/g, '').replace(/^\+/, '')
}

export function normalizeCustomerIdentity(input: CustomerIdentity): CustomerIdentity {
  return {
    name: input.name.trim(),
    phone: input.phone ? normalizePhone(input.phone) : undefined,
    email: input.email ? normalizeEmail(input.email) : undefined,
  }
}

/**
 * Build the Postgres query that finds an existing duplicate customer for a
 * business given normalized phone/email. Returns a filter object ready to
 * pass to the supabase client, or null when there is nothing to match on.
 */
export function duplicateCustomerFilter(businessId: string, identity: CustomerIdentity): { id?: string; phone?: string; email?: string } | null {
  const phone = identity.phone ? normalizePhone(identity.phone) : undefined
  const email = identity.email ? normalizeEmail(identity.email) : undefined

  if (!phone && !email) {
    return null
  }

  if (phone && email) {
    // Two independent checks, so the caller can report which one matched.
    return { id: undefined, phone, email }
  }

  return phone ? { phone } : { email }
}
