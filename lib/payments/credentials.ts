/**
 * Per-business Paystack credential handling (Phase 3.1).
 *
 * The Paystack secret key ALWAYS lives in Supabase Vault. The server writes it
 * through the public.create_secret RPC (migration 003) and binds the resulting
 * secret id to businesses.paystack_secret_key_secret_id. The only read path is
 * public.get_business_secret(p_business_id, 'paystack') (migration 003), which is
 * security-definer and granted to the service role alone — a business session
 * can never resolve the key. Secret material never appears in any payload, log,
 * or connection row.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { logger } from '@/lib/logger'

export class PaymentCredentialError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PaymentCredentialError'
  }
}

export function paystackSecretName(businessId: string): string {
  return `business_paystack:${businessId}`
}

/**
 * Write the Paystack secret key to Vault, bind it to the business, and mark the
 * integration connection connected. Returns the Vault secret id.
 */
export async function writePaystackSecret(
  admin: SupabaseClient,
  businessId: string,
  secretKey: string,
): Promise<string> {
  const { data, error } = await admin.rpc('create_secret', {
    secret: secretKey,
    name: paystackSecretName(businessId),
  })

  if (error || !data) {
    logger.error('Paystack secret write failed', { businessId, error: error?.message })
    throw new PaymentCredentialError('Unable to store Paystack secret key.')
  }

  const secretId = data as string

  const { error: bindError } = await admin
    .from('businesses')
    .update({ paystack_secret_key_secret_id: secretId })
    .eq('id', businessId)

  if (bindError) {
    logger.error('Paystack secret bind failed', { businessId, error: bindError.message })
    throw new PaymentCredentialError('Unable to bind Paystack secret key.')
  }

  await setConnectionStatus(admin, businessId, 'connected')

  return secretId
}

/** Clear the business's Paystack secret reference and mark the connection disconnected. */
export async function clearPaystackSecret(admin: SupabaseClient, businessId: string): Promise<void> {
  const { error } = await admin
    .from('businesses')
    .update({ paystack_secret_key_secret_id: null })
    .eq('id', businessId)

  if (error) {
    logger.error('Paystack secret clear failed', { businessId, error: error.message })
    throw new PaymentCredentialError('Unable to remove Paystack secret key.')
  }

  await setConnectionStatus(admin, businessId, 'disconnected')
}

/**
 * Read a business's decrypted Paystack secret key. Returns null when none is
 * configured. Never log the returned value.
 */
export async function getPaystackSecretKey(admin: SupabaseClient, businessId: string): Promise<string | null> {
  const { data, error } = await admin.rpc('get_business_secret', {
    p_business_id: businessId,
    p_provider: 'paystack',
  })

  if (error) {
    logger.error('Paystack secret read failed', { businessId, error: error.message })
    throw new PaymentCredentialError('Unable to read Paystack secret key.')
  }

  return (data as string | null) ?? null
}

/** Whether a business has a Paystack secret configured (does not decrypt it). */
export async function isPaystackConfigured(admin: SupabaseClient, businessId: string): Promise<boolean> {
  const { data } = await admin
    .from('businesses')
    .select('paystack_secret_key_secret_id')
    .eq('id', businessId)
    .maybeSingle()

  return Boolean(data?.paystack_secret_key_secret_id)
}

/** Best-effort bookkeeping row so the integrations view reflects the state. */
async function setConnectionStatus(
  admin: SupabaseClient,
  businessId: string,
  status: 'connected' | 'disconnected',
): Promise<void> {
  const { error } = await admin
    .from('integration_connections')
    .upsert(
      { business_id: businessId, provider: 'paystack', status },
      { onConflict: 'business_id,provider' },
    )

  if (error) {
    // Non-fatal: the credential itself is stored/bound; the status row is cosmetic.
    logger.error('Paystack connection status update failed', { businessId, status, error: error.message })
  }
}
