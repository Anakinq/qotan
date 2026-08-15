/**
 * Customer identity mapping (Phase 4.4A, Part 6).
 *
 * External channel identity is mapped to a Qotan customer SERVER-SIDE. An
 * inbound webhook can never specify a customer_id; the resolution below is the
 * only place a channel identity becomes a customer, and it is scoped to the
 * already-routed business and its channel connection.
 *
 * Deliberately conservative:
 *   * An unknown sender NEVER auto-creates a customer. UNRESOLVED is NOT
 *     AUTHORIZED: the identity (and its conversation/messages) is still
 *     recorded, but customer-scoped actions stay blocked.
 *   * We only LINK an identity to an existing customer when a deterministic,
 *     unique match exists (whatsapp: normalized phone; email: normalized
 *     email) — matching the business's own customer deduplication rules
 *     (lib/business/customers.ts). No fuzzy matching, ever.
 */

import { normalizeEmail, normalizePhone } from '@/lib/business/customers'
import { logger } from '@/lib/logger'

import { CHANNEL_AUDIT_EVENTS, logChannelEvent } from './audit'
import { ChannelIdentityError } from './errors'
import type { ChannelConnectionLike, ChannelDb, ChannelIdentityResult, ChannelType } from './types'

export interface ResolveIdentityOptions {
  externalUsername?: string | null
  displayName?: string | null
  metadata?: Record<string, unknown>
}

type IdentityRow = Record<string, unknown>

function mapIdentityRow(row: IdentityRow): ChannelIdentityResult {
  const customerId = (row.customer_id as string | null) ?? null
  return {
    channelIdentityId: row.id as string,
    customerId,
    status: customerId ? 'resolved' : 'unresolved',
    created: false,
  }
}

/**
 * Deterministic, exact-match-only lookup of an existing customer for a channel
 * identity. Returns null when no unique match exists.
 */
export async function matchExistingCustomer(
  admin: ChannelDb,
  businessId: string,
  channel: ChannelType,
  externalUserId: string,
): Promise<string | null> {
  if (channel === 'whatsapp') {
    const phone = normalizePhone(externalUserId)
    if (phone.length === 0) {
      return null
    }
    const { data, error } = await admin
      .from('customers')
      .select('id')
      .eq('business_id', businessId)
      .eq('phone', phone)
      .maybeSingle()

    if (error) {
      logger.error('Customer phone lookup failed', { businessId, channel, error: error.message })
      throw new ChannelIdentityError('Unable to match channel identity to a customer.')
    }
    return (data as { id: string } | null)?.id ?? null
  }

  if (channel === 'email') {
    const email = normalizeEmail(externalUserId)
    if (email.length === 0) {
      return null
    }
    const { data, error } = await admin
      .from('customers')
      .select('id')
      .eq('business_id', businessId)
      .eq('email', email)
      .maybeSingle()

    if (error) {
      logger.error('Customer email lookup failed', { businessId, channel, error: error.message })
      throw new ChannelIdentityError('Unable to match channel identity to a customer.')
    }
    return (data as { id: string } | null)?.id ?? null
  }

  // web/telegram/instagram/facebook/x/tiktok have no deterministic customer
  // match — the identity stays unresolved until explicitly linked.
  return null
}

/**
 * Get-or-create the channel identity for an external sender, then LINK it to an
 * existing customer when a deterministic match exists. Never creates customers.
 */
export async function resolveChannelIdentity(
  admin: ChannelDb,
  connection: ChannelConnectionLike,
  externalUserId: string,
  options: ResolveIdentityOptions = {},
): Promise<ChannelIdentityResult> {
  const businessId = connection.businessId
  const channel = connection.channel

  const existing = await admin
    .from('channel_identities')
    .select('*')
    .eq('business_id', businessId)
    .eq('channel_connection_id', connection.id)
    .eq('external_user_id', externalUserId)
    .maybeSingle()

  if (existing.error) {
    logger.error('Channel identity lookup failed', { businessId, channel, error: existing.error.message })
    throw new ChannelIdentityError('Unable to resolve channel identity.')
  }

  if (existing.data) {
    const touch: Record<string, unknown> = { last_seen_at: new Date().toISOString() }
    if (options.displayName) touch.display_name = options.displayName.trim().slice(0, 200)
    if (options.externalUsername) touch.external_username = options.externalUsername.trim().slice(0, 200)

    const updated = await admin
      .from('channel_identities')
      .update(touch)
      .eq('id', existing.data.id as string)
      .select('customer_id')
      .maybeSingle()

    if (updated.error) {
      logger.error('Channel identity touch failed', { businessId, channel, error: updated.error.message })
    }

    return mapIdentityRow({ ...(existing.data as IdentityRow), ...touch, id: existing.data.id as string })
  }

  const inserted = await admin
    .from('channel_identities')
    .insert({
      business_id: businessId,
      channel_connection_id: connection.id,
      channel,
      external_user_id: externalUserId,
      external_username: options.externalUsername?.trim().slice(0, 200) ?? null,
      display_name: options.displayName?.trim().slice(0, 200) ?? null,
      customer_id: null,
      metadata: options.metadata ?? {},
    })
    .select('*')
    .maybeSingle()

  let identityRow: IdentityRow | null = null

  if (inserted.data) {
    identityRow = inserted.data as IdentityRow
  } else if ((inserted.error as { code?: string } | null)?.code === '23505') {
    // Concurrent insertion lost the race — read the winning row.
    const refetch = await admin
      .from('channel_identities')
      .select('*')
      .eq('business_id', businessId)
      .eq('channel_connection_id', connection.id)
      .eq('external_user_id', externalUserId)
      .maybeSingle()
    if (refetch.error) {
      logger.error('Channel identity refetch failed', { businessId, channel, error: refetch.error.message })
      throw new ChannelIdentityError('Unable to resolve channel identity.')
    }
    identityRow = (refetch.data as IdentityRow | null) ?? null
  } else {
    logger.error('Channel identity creation failed', { businessId, channel, error: inserted.error?.message })
    throw new ChannelIdentityError('Unable to create channel identity.')
  }

  if (!identityRow) {
    throw new ChannelIdentityError('Unable to resolve channel identity.')
  }

  const identityId = identityRow.id as string
  const matchedCustomerId = await matchExistingCustomer(admin, businessId, channel, externalUserId)

  const result: ChannelIdentityResult = {
    channelIdentityId: identityId,
    customerId: null,
    status: 'unresolved',
    created: true,
  }

  if (matchedCustomerId) {
    const linked = await admin
      .from('channel_identities')
      .update({ customer_id: matchedCustomerId })
      .eq('id', identityId)
      .eq('business_id', businessId)
      .select('customer_id')
      .maybeSingle()

    if (linked.error) {
      logger.error('Channel identity link failed', { businessId, channel, error: linked.error.message })
    } else {
      result.customerId = matchedCustomerId
      result.status = 'resolved'
      await logChannelEvent(admin, {
        businessId,
        channel,
        action: CHANNEL_AUDIT_EVENTS.identityLinked,
        metadata: { channelIdentityId: identityId, customerId: matchedCustomerId },
      })
    }
  }

  if (result.created && result.status === 'unresolved') {
    await logChannelEvent(admin, {
      businessId,
      channel,
      action: CHANNEL_AUDIT_EVENTS.identityCreated,
      metadata: { channelIdentityId: identityId },
    })
  }

  return result
}

/**
 * Explicitly link an identity to a customer. Verifies the customer belongs to
 * the same business before linking (cross-tenant links are refused).
 */
export async function linkChannelIdentityToCustomer(
  admin: ChannelDb,
  businessId: string,
  channelIdentityId: string,
  customerId: string,
  actor: string | null = null,
): Promise<ChannelIdentityResult> {
  const identity = await admin
    .from('channel_identities')
    .select('channel')
    .eq('business_id', businessId)
    .eq('id', channelIdentityId)
    .maybeSingle()

  if (identity.error || !identity.data) {
    throw new ChannelIdentityError('Channel identity not found.')
  }

  const customer = await admin
    .from('customers')
    .select('id')
    .eq('business_id', businessId)
    .eq('id', customerId)
    .maybeSingle()

  if (customer.error || !customer.data) {
    throw new ChannelIdentityError('Customer not found in this business.')
  }

  const updated = await admin
    .from('channel_identities')
    .update({ customer_id: customerId })
    .eq('business_id', businessId)
    .eq('id', channelIdentityId)
    .select('customer_id')
    .maybeSingle()

  if (updated.error) {
    logger.error('Channel identity link failed', { businessId, channelIdentityId, error: updated.error.message })
    throw new ChannelIdentityError('Unable to link channel identity.')
  }

  const channel = identity.data.channel as ChannelType
  await logChannelEvent(admin, {
    businessId,
    channel,
    action: CHANNEL_AUDIT_EVENTS.identityLinked,
    actor,
    metadata: { channelIdentityId, customerId },
  })

  return {
    channelIdentityId,
    customerId,
    status: 'resolved',
    created: false,
  }
}

export async function unlinkChannelIdentityCustomer(
  admin: ChannelDb,
  businessId: string,
  channelIdentityId: string,
  actor: string | null = null,
): Promise<ChannelIdentityResult> {
  const identity = await admin
    .from('channel_identities')
    .select('channel')
    .eq('business_id', businessId)
    .eq('id', channelIdentityId)
    .maybeSingle()

  if (identity.error || !identity.data) {
    throw new ChannelIdentityError('Channel identity not found.')
  }

  const updated = await admin
    .from('channel_identities')
    .update({ customer_id: null })
    .eq('business_id', businessId)
    .eq('id', channelIdentityId)
    .select('customer_id')
    .maybeSingle()

  if (updated.error) {
    logger.error('Channel identity unlink failed', { businessId, channelIdentityId, error: updated.error.message })
    throw new ChannelIdentityError('Unable to unlink channel identity.')
  }

  const channel = identity.data.channel as ChannelType
  await logChannelEvent(admin, {
    businessId,
    channel,
    action: CHANNEL_AUDIT_EVENTS.identityUnlinked,
    actor,
    metadata: { channelIdentityId },
  })

  return {
    channelIdentityId,
    customerId: null,
    status: 'unresolved',
    created: false,
  }
}
