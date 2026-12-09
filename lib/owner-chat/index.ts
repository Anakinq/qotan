/**
 * Owner-by-chat link management (Phase 4.3).
 *
 * Generates one-time link codes that owners use to connect their
 * Telegram/WhatsApp identity to their platform owner role.
 */

import { logger } from '@/lib/logger'
import { randomBytes } from 'node:crypto'
import type { ChannelDb } from '@/lib/channels/types'

export interface OwnerChatLink {
  id: string
  ownerUserId: string
  businessId: string
  channel: 'telegram' | 'whatsapp'
  channelConnectionId: string
  channelIdentityId: string
  externalUserId: string
  externalUsername: string | null
  linkCode: string
  linkCodeExpiresAt: string
  linkedAt: string | null
  lastUsedAt: string | null
  revokedAt: string | null
  createdAt: string
}

export interface CreateLinkCodeInput {
  ownerUserId: string
  businessId: string
  channel: 'telegram' | 'whatsapp'
  channelConnectionId: string
  ttlMinutes?: number
}

export interface LinkCodeResult {
  linkCode: string
  expiresAt: string
}

/** Generate a cryptographically secure, URL-safe link code. */
function generateLinkCode(): string {
  return randomBytes(16).toString('base64url')
}

/** Create a one-time link code for an owner to connect their chat identity. */
export async function createOwnerChatLinkCode(
  admin: ChannelDb,
  input: CreateLinkCodeInput,
): Promise<LinkCodeResult> {
  const ttlMinutes = input.ttlMinutes ?? 15
  const now = new Date()
  const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000)
  const linkCode = generateLinkCode()

  // Revoke any existing active link for this owner/business/channel
  await admin
    .from('owner_chat_links')
    .update({ revoked_at: now.toISOString() })
    .eq('owner_user_id', input.ownerUserId)
    .eq('business_id', input.businessId)
    .eq('channel', input.channel)
    .is('revoked_at', null)

  const { error } = await admin.from('owner_chat_links').insert({
    owner_user_id: input.ownerUserId,
    business_id: input.businessId,
    channel: input.channel,
    channel_connection_id: input.channelConnectionId,
    external_user_id: '', // Will be filled when linked
    link_code: linkCode,
    link_code_expires_at: expiresAt.toISOString(),
  }).select('id').single()

  if (error) {
    logger.error('Owner chat link code creation failed', { ownerUserId: input.ownerUserId, businessId: input.businessId, error: error.message })
    throw new Error('Failed to create link code')
  }

  return { linkCode, expiresAt: expiresAt.toISOString() }
}

/** Validate and consume a link code — binds the external identity. */
export async function consumeOwnerChatLinkCode(
  admin: ChannelDb,
  linkCode: string,
  externalUserId: string,
  externalUsername: string | null = null,
): Promise<OwnerChatLink | null> {
  const now = new Date().toISOString()

  const { data, error } = await admin
    .from('owner_chat_links')
    .select('*')
    .eq('link_code', linkCode)
    .is('revoked_at', null)
    .gt('link_code_expires_at', now)
    .maybeSingle()

  if (error || !data) {
    return null
  }

  const row = data as Record<string, unknown>

  // Find the channel_identity for this external user
  const { data: identity } = await admin
    .from('channel_identities')
    .select('id')
    .eq('business_id', row.business_id)
    .eq('external_user_id', externalUserId)
    .maybeSingle()

  const channelIdentityId = (identity as { id?: string } | null)?.id ?? null

  // Update with external identity and mark as linked
  const { data: updated, error: updateError } = await admin
    .from('owner_chat_links')
    .update({
      external_user_id: externalUserId,
      external_username: externalUsername,
      linked_at: now,
      last_used_at: now,
      channel_identity_id: channelIdentityId,
    })
    .eq('id', row.id)
    .select('*')
    .single()

  if (updateError || !updated) {
    logger.error('Owner chat link consume failed', { linkCode, error: updateError?.message })
    return null
  }

  return mapRow(updated as Record<string, unknown>)
}

/** Get active owner chat link by external identity (for message routing). */
export async function getOwnerChatLinkByExternal(
  admin: ChannelDb,
  channel: 'telegram' | 'whatsapp',
  externalUserId: string,
): Promise<OwnerChatLink | null> {

  const { data, error } = await admin
    .from('owner_chat_links')
    .select('*')
    .eq('channel', channel)
    .eq('external_user_id', externalUserId)
    .is('revoked_at', null)
    .not('linked_at', 'is', null)
    .maybeSingle()

  if (error || !data) return null
  return mapRow(data as Record<string, unknown>)
}

/** Check if an external identity is linked to an owner for a business. */
export async function isOwnerChatIdentity(
  admin: ChannelDb,
  businessId: string,
  channel: 'telegram' | 'whatsapp',
  externalUserId: string,
): Promise<{ isOwner: boolean; link?: OwnerChatLink }> {
  const link = await getOwnerChatLinkByExternal(admin, channel, externalUserId)
  if (!link) return { isOwner: false }
  if (link.businessId !== businessId) return { isOwner: false }
  return { isOwner: true, link }
}

/** Revoke all active links for an owner/business/channel. */
export async function revokeOwnerChatLinks(
  admin: ChannelDb,
  ownerUserId: string,
  businessId: string,
  channel: 'telegram' | 'whatsapp',
): Promise<void> {
  await admin
    .from('owner_chat_links')
    .update({ revoked_at: new Date().toISOString() })
    .eq('owner_user_id', ownerUserId)
    .eq('business_id', businessId)
    .eq('channel', channel)
    .is('revoked_at', null)
}

/** Update last_used_at timestamp. */
export async function touchOwnerChatLink(admin: ChannelDb, linkId: string): Promise<void> {
  await admin
    .from('owner_chat_links')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', linkId)
}

function mapRow(row: Record<string, unknown>): OwnerChatLink {
  return {
    id: row.id as string,
    ownerUserId: row.owner_user_id as string,
    businessId: row.business_id as string,
    channel: row.channel as 'telegram' | 'whatsapp',
    channelConnectionId: row.channel_connection_id as string,
    channelIdentityId: row.channel_identity_id as string,
    externalUserId: row.external_user_id as string,
    externalUsername: (row.external_username as string | null) ?? null,
    linkCode: row.link_code as string,
    linkCodeExpiresAt: row.link_code_expires_at as string,
    linkedAt: (row.linked_at as string | null) ?? null,
    lastUsedAt: (row.last_used_at as string | null) ?? null,
    revokedAt: (row.revoked_at as string | null) ?? null,
    createdAt: row.created_at as string,
  }
}

/** Get active link code for display in dashboard. */
export async function getActiveLinkCode(
  admin: ChannelDb,
  ownerUserId: string,
  businessId: string,
  channel: 'telegram' | 'whatsapp',
): Promise<{ linkCode: string; expiresAt: string } | null> {
  const { data, error } = await admin
    .from('owner_chat_links')
    .select('link_code, link_code_expires_at, linked_at, external_user_id')
    .eq('owner_user_id', ownerUserId)
    .eq('business_id', businessId)
    .eq('channel', channel)
    .is('revoked_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error || !data) return null
  const row = data as Record<string, unknown>
  return {
    linkCode: row.link_code as string,
    expiresAt: row.link_code_expires_at as string,
  }
}

/** Toggle AI pause state for a business. */
export async function toggleBusinessAiPause(
  admin: ChannelDb,
  businessId: string,
  pause: boolean,
  actorId: string,
): Promise<void> {
  const { error } = await admin
    .from('businesses')
    .update({
      ai_paused: pause,
      ai_paused_by: pause ? actorId : null,
      ai_paused_at: pause ? new Date().toISOString() : null,
    })
    .eq('id', businessId)

  if (error) {
    logger.error('Business AI pause toggle failed', { businessId, pause, error: error.message })
    throw new Error('Failed to toggle AI pause')
  }
}

export interface OwnerChatConfirmation {
  id: string
  linkId: string
  businessId: string
  ownerUserId: string
  command: string
  args: string[]
  code: string
  expiresAt: string
  consumedAt: string | null
  createdAt: string
}

export interface CreateConfirmationInput {
  linkId: string
  businessId: string
  ownerUserId: string
  command: string
  args: string[]
  ttlMinutes?: number
}

/** Create a one-time confirmation code for a write command. */
export async function createConfirmation(
  admin: ChannelDb,
  input: CreateConfirmationInput,
): Promise<{ code: string; expiresAt: string } | null> {
  const ttlMinutes = input.ttlMinutes ?? 5
  const now = new Date()
  const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000)
  const code = Math.random().toString(36).slice(2, 10)

  // Check rate limit
  const { data: rateOk } = await admin.rpc('check_owner_chat_confirmation_rate_limit', { p_link_id: input.linkId })
  if (!rateOk) {
    return null
  }

  const { error } = await admin.from('owner_chat_confirmations').insert({
    link_id: input.linkId,
    business_id: input.businessId,
    owner_user_id: input.ownerUserId,
    command: input.command,
    args: input.args,
    code: code,
    expires_at: expiresAt.toISOString(),
  })

  if (error) {
    logger.error('Owner chat confirmation creation failed', { linkId: input.linkId, error: error.message })
    return null
  }

  return { code, expiresAt: expiresAt.toISOString() }
}

/** Validate and consume a confirmation code. */
export async function consumeConfirmation(
  admin: ChannelDb,
  code: string,
): Promise<{ command: string; args: string[]; businessId: string; ownerUserId: string } | null> {
  const now = new Date().toISOString()

  const { data, error } = await admin
    .from('owner_chat_confirmations')
    .select('*')
    .eq('code', code)
    .is('consumed_at', null)
    .gt('expires_at', now)
    .maybeSingle()

  if (error || !data) {
    return null
  }

  const row = data as Record<string, unknown>

  // Mark as consumed
  const { error: updateError } = await admin
    .from('owner_chat_confirmations')
    .update({ consumed_at: now })
    .eq('id', row.id)

  if (updateError) {
    logger.error('Owner chat confirmation consume failed', { code, error: updateError.message })
    return null
  }

  const rowData = row as Record<string, unknown>
  return {
    command: rowData.command as string,
    args: (rowData.args as string[]) ?? [],
    businessId: rowData.business_id as string,
    ownerUserId: rowData.owner_user_id as string,
  }
}

/** Clean up expired confirmations (can be run periodically). */
export async function cleanupExpiredConfirmations(admin: ChannelDb): Promise<void> {
  const now = new Date().toISOString()
  await admin
    .from('owner_chat_confirmations')
    .delete()
    .lt('expires_at', now)
}