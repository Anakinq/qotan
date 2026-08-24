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
    .maybeSingle()

  if (error) {
    throw error
  }

  return data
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
    .select('business_id, role, businesses:business_id(id, name, slug, description, logo, status, owner_id, onboarding_state, created_at, updated_at)')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })

  if (!withOnboarding.error) {
    return (withOnboarding.data ?? []).map((membership) => ({
      ...(membership.businesses as object),
      role: membership.role as BusinessRole,
    })) as UserBusiness[]
  }

  // Fallback when migration 021 not yet applied (42703 undefined_column)
  const code = (withOnboarding.error as { code?: string }).code
  if (code === '42703' || withOnboarding.error.message?.includes('onboarding_state')) {
    const fallback = await supabase
      .from('business_members')
      .select('business_id, role, businesses:business_id(id, name, slug, description, logo, status, owner_id, created_at, updated_at)')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
    if (fallback.error) throw fallback.error
    return (fallback.data ?? []).map((membership) => ({
      ...(membership.businesses as object),
      onboarding_state: null,
      role: membership.role as BusinessRole,
    })) as UserBusiness[]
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
