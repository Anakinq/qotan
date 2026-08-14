import { createClient } from '@supabase/supabase-js'

import { getServerSupabaseConfig } from '@/lib/env'
import type { IntegrationProvider } from '@/lib/types/database'

function getSupabaseAdmin() {
  const { url, serviceRoleKey } = getServerSupabaseConfig()
  return createClient(url, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } })
}

export type { IntegrationProvider } from '@/lib/types/database'

/**
 * Read a business's stored provider secret out of Vault.
 * Backed by the public.get_business_secret() RPC (migration 003), which is
 * security-definer and granted to the service role only.
 */
export async function getBusinessSecret(businessId: string, provider: IntegrationProvider) {
  const { data, error } = await getSupabaseAdmin().rpc('get_business_secret', {
    p_business_id: businessId,
    p_provider: provider,
  })
  if (error) throw error
  return (data as string | null) ?? null
}

export async function getConnection(businessId: string, provider: IntegrationProvider) {
  const { data, error } = await getSupabaseAdmin()
    .from('integration_connections')
    .select('id,business_id,provider,status,external_id,phone_number,last_error,connected_at,updated_at')
    .eq('business_id', businessId)
    .eq('provider', provider)
    .maybeSingle()
  if (error) throw error
  return data
}

/**
 * Store a provider secret in Vault and return its secret id.
 * Backed by the public.create_secret() RPC (migration 003).
 */
export async function writeVaultSecret(name: string, secret: string) {
  const { data, error } = await getSupabaseAdmin().rpc('create_secret', { secret, name })
  if (error) throw error
  return data as string
}

export { getSupabaseAdmin }
