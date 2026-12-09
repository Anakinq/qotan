import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import type { BusinessRole, UserBusiness } from '@/lib/types/database'

export type { BusinessRole } from '@/lib/types/database'

export async function getUserBusinessMembership(userId: string, businessId: string) {
  const supabase = createAdminSupabaseClient()

  const { data, error } = await supabase
    .from('business_members')
    .select('id, business_id, user_id, role, status')
    .eq('user_id', userId)
    .eq('business_id', businessId)
    .eq('status', 'active')
    .maybeSingle()

  if (error) {
    throw error
  }

  if (!data) return null

  const { data: business, error: businessError } = await supabase
    .from('businesses')
    .select('id')
    .eq('id', businessId)
    .is('deleted_at', null)
    .maybeSingle()

  if (businessError) throw businessError
  return business ? data : null
}

export async function isBusinessAvailable(supabase: { from: (table: string) => any }, businessId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('businesses')
    .select('id')
    .eq('id', businessId)
    .is('deleted_at', null)
    .maybeSingle()

  if (error) throw error
  return Boolean(data)
}

function getVisibleBusiness(value: unknown): Record<string, unknown> | null {
  const row = Array.isArray(value) ? value[0] : value
  if (!row || typeof row !== 'object') return null
  const business = { ...(row as Record<string, unknown>) }
  if (business.deleted_at) return null
  delete business.deleted_at
  return business
}

/**
 * Every business the user belongs to, joined with the membership role.
 * Uses the admin client (service role) so the profile RLS policy does not
 * hide rows the caller is legitimately a member of; membership is still
 * scoped by user_id.
 */
export async function getUserBusinesses(userId: string): Promise<UserBusiness[]> {
  const supabase = createAdminSupabaseClient()

  const withOnboarding = await supabase
    .from('business_members')
    .select('business_id, role, businesses:business_id(id, name, slug, description, logo, status, owner_id, onboarding_state, created_at, updated_at, deleted_at)')
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('created_at', { ascending: false })

  if (!withOnboarding.error) {
    return (withOnboarding.data ?? []).flatMap((membership) => {
      const visibleBusiness = getVisibleBusiness(membership.businesses)
      if (!visibleBusiness) return []
      return [{
        ...visibleBusiness,
        role: membership.role as BusinessRole,
      } as UserBusiness]
    })
  }

  // Fallback when migration 021 not yet applied (42703 undefined_column)
  const code = (withOnboarding.error as { code?: string }).code
  if (code === '42703' || withOnboarding.error.message?.includes('onboarding_state')) {
    const fallback = await supabase
      .from('business_members')
      .select('business_id, role, businesses:business_id(id, name, slug, description, logo, status, owner_id, created_at, updated_at, deleted_at)')
      .eq('user_id', userId)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
    if (fallback.error) throw fallback.error
    return (fallback.data ?? []).flatMap((membership) => {
      const visibleBusiness = getVisibleBusiness(membership.businesses)
      if (!visibleBusiness) return []
      return [{
        ...visibleBusiness,
        onboarding_state: null,
        role: membership.role as BusinessRole,
      } as UserBusiness]
    })
  }

  throw withOnboarding.error
}

export async function ensureBusinessAccess(userId: string, businessId: string, requiredRole: BusinessRole[] = ['owner', 'admin', 'staff']) {
  const membership = await getUserBusinessMembership(userId, businessId)

  if (!membership) {
    throw new Error('Business access denied')
  }

  if (!requiredRole.includes((membership.role as BusinessRole) ?? 'staff')) {
    throw new Error('Insufficient business permissions')
  }

  return membership
}
