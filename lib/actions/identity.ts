/**
 * Customer identity verification — the server-side binding between a web
 * conversation and a customer.
 *
 * The action engine's authorization subject is the conversation's persisted
 * customer_id (ai_conversations.customer_id). That value must never be accepted
 * on trust from the browser: it is verified here against the customers table,
 * scoped to the business, BEFORE it is persisted. Unknown or foreign ids are
 * rejected so a conversation can only ever act for a customer the business
 * actually owns.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

export type VerifyCustomerResult = { ok: true; customerId: string } | { ok: true; customerId: null } | { ok: false }

/**
 * Verifies the given customer id (if any) belongs to the business.
 * `null` means "no customer identity" and is allowed (the engine will refuse
 * customer-scoped actions for such conversations). A provided id that does not
 * resolve inside this business is rejected (fail closed).
 */
export async function verifyConversationCustomer(
  supabase: Pick<SupabaseClient, 'from'>,
  businessId: string,
  customerId: string | null,
): Promise<VerifyCustomerResult> {
  if (customerId === null) return { ok: true, customerId: null }

  const { data, error } = await supabase
    .from('customers')
    .select('id')
    .eq('business_id', businessId)
    .eq('id', customerId)
    .maybeSingle()

  if (error || !data) return { ok: false }
  return { ok: true, customerId: data.id }
}
