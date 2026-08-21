/**
 * Unified channel inbox (Phase 4.4G).
 *
 * The business-facing view of everything flowing through its channels. It is a
 * read/aggregate layer over the EXISTING 4.4A-4.4F tables — no new inbox
 * tables — and a single operator-send path that reuses the existing outbound
 * queue + bridge.
 *
 *   conversations      = ai_conversations that have at least one
 *                        channel_message row (web AI-test conversations have
 *                        none and are excluded naturally)
 *   message history    = channel_messages (transport log) merged with
 *                        channel_outbound_messages (delivery queue), sorted by
 *                        time — so history survives a later disconnect
 *   read/unread        = ai_conversations.read_at (conversation-level,
 *                        tenant-isolated; NULL = never read)
 *   delivery status    = mapped ONLY from real queue state
 *                        (queued/processing -> pending, sent -> sent,
 *                        failed -> failed) — never fabricated
 *   operator send      = enqueueOperatorChannelOutbound into the SAME
 *                        channel_outbound_messages queue, delivered by the
 *                        existing bridge; guards fail closed (conversation
 *                        owned, channel connected, outbound enabled)
 *
 * Security: every read is business-scoped; the DTOs expose NO credentials, NO
 * external_user_id (raw provider ids/phones) and only safe failure text. The
 * audit events carry ids and codes only.
 */

import { logger } from '@/lib/logger'

import { CHANNEL_AUDIT_EVENTS, logChannelEvent } from './audit'
import { channelConversationKey, MAX_MESSAGE_TEXT_LENGTH } from './constants'
import { ChannelConversationError, ChannelDisabledError, ChannelInputError } from './errors'
import { scheduleChannelOutboundProcessing } from './outbound/bridge'
import { enqueueOperatorChannelOutbound } from './outbound/queue'
import type {
  ChannelConnectionStatus,
  ChannelDb,
  ChannelHealthStatus,
  ChannelMessageDirection,
  ChannelMessageType,
  ChannelType,
} from './types'

/** Operational delivery state surfaced to the inbox. 'delivered' is never fabricated. */
export type InboxDeliveryStatus = 'pending' | 'sent' | 'failed'

export interface InboxContact {
  displayName: string | null
  customerName: string | null
  /** Internal customer id when the contact is linked to a customer profile. */
  customerId: string | null
}

export interface InboxLatestMessage {
  text: string | null
  direction: 'inbound' | 'outbound'
  createdAt: string
  messageType: ChannelMessageType
  deliveryStatus: InboxDeliveryStatus | null
  deliveryErrorCode: string | null
  deliveryRetryable: boolean | null
}

export interface InboxConversationListItem {
  conversationId: string
  channel: ChannelType
  status: string
  title: string | null
  contact: InboxContact
  assignedTo: string | null
  assignedAt: string | null
  unread: boolean
  unreadCount: number
  messageCount: number
  latestMessage: InboxLatestMessage | null
  lastActivityAt: string
}

export interface InboxMessage {
  messageId: string
  conversationId: string
  direction: 'inbound' | 'outbound'
  /** channel = raw inbound transport; assistant/operator = outbound author. */
  source: 'channel' | 'assistant' | 'operator'
  text: string | null
  messageType: string
  createdAt: string
  sender: string | null
  deliveryStatus: InboxDeliveryStatus | null
  /** Safe failure text when delivery failed — never a secret. */
  deliveryError: string | null
  /** Error code from the outbound error classification (e.g. OUTBOUND_AUTH). */
  deliveryErrorCode: string | null
  /** Whether the system will retry delivery. false = terminal failure. */
  deliveryRetryable: boolean | null
}

export interface InboxChannelState {
  connectionStatus: ChannelConnectionStatus
  healthStatus: ChannelHealthStatus
  inboundEnabled: boolean
  outboundEnabled: boolean
  connectedAt: string | null
}

export interface InboxConversationDetail {
  conversationId: string
  channel: ChannelType
  status: string
  title: string | null
  createdAt: string
  updatedAt: string
  contact: InboxContact
  channelState: InboxChannelState
  unread: boolean
  unreadCount: number
  messages: InboxMessage[]
}

export interface InboxListInput {
  channel?: ChannelType
  status?: string
  assigned_to?: string | null
  unread?: boolean
  search?: string
  page?: number
  pageSize?: number
}

export interface InboxOperatorSendInput {
  text: string
  clientMessageId: string
}

export type InboxOperatorSendResult =
  | { status: 'queued'; outboundMessageId: string }
  | { status: 'duplicate'; outboundMessageId: string }

type Row = Record<string, unknown>

/** Row sets are bounded; counts/ordering are approximate at very large volumes. */
const INBOX_ROW_CAP = 10000
const INBOX_MESSAGE_CAP = 2000

function parseIdentityIdFromExternalId(externalId: string | null | undefined): string | null {
  if (typeof externalId !== 'string') return null
  const prefix = channelConversationKey('')
  if (!externalId.startsWith(prefix)) return null
  const id = externalId.slice(prefix.length)
  return id.length > 0 ? id : null
}

function mapDeliveryStatus(status: unknown): InboxDeliveryStatus | null {
  if (status === 'queued' || status === 'processing') return 'pending'
  if (status === 'sent') return 'sent'
  if (status === 'failed') return 'failed'
  return null
}

function safeDeliveryError(lastError: unknown): string | null {
  if (lastError && typeof lastError === 'object' && 'message' in lastError) {
    const message = (lastError as { message: unknown }).message
    return typeof message === 'string' && message.length > 0 ? message : null
  }
  return null
}

function safeDeliveryErrorCode(lastError: unknown): string | null {
  if (lastError && typeof lastError === 'object' && 'code' in lastError) {
    const code = (lastError as { code: unknown }).code
    return typeof code === 'string' && code.length > 0 ? code : null
  }
  return null
}

function safeDeliveryRetryable(lastError: unknown): boolean | null {
  if (lastError && typeof lastError === 'object' && 'retryable' in lastError) {
    const retryable = (lastError as { retryable: unknown }).retryable
    return typeof retryable === 'boolean' ? retryable : null
  }
  return null
}

function toInboxContact(identity: Row | null, customerName: string | null): InboxContact {
  if (!identity) {
    return { displayName: null, customerName: null, customerId: null }
  }
  const displayName = (identity.display_name as string | null) ?? (identity.external_username as string | null) ?? null
  return {
    displayName,
    customerName,
    customerId: (identity.customer_id as string | null) ?? null,
  }
}

function isAfter(a: string | undefined, b: string | undefined): boolean {
  if (typeof a !== 'string') return false
  if (typeof b !== 'string') return true
  return a > b
}

async function getCustomerName(client: ChannelDb, businessId: string, customerId: string | null): Promise<string | null> {
  if (!customerId) return null
  const { data, error } = await client
    .from('customers')
    .select('id, name')
    .eq('business_id', businessId)
    .eq('id', customerId)
    .maybeSingle()
  if (error) {
    logger.error('Inbox customer lookup failed', { businessId, error: error.message })
    throw error
  }
  return (data as { name?: string | null } | null)?.name ?? null
}

/**
 * Resolve the channel identity behind a conversation. Prefers the deterministic
 * external_id key (channel_identity:<id>); falls back to the newest inbound
 * message's identity when the key is absent. Both are business-scoped.
 */
async function resolveConversationIdentity(
  client: ChannelDb,
  businessId: string,
  conversation: Row,
  fallbackIdentityId: string | null,
): Promise<Row | null> {
  const keyedId = parseIdentityIdFromExternalId(conversation.external_id as string | null)
  const candidateIds = [keyedId, fallbackIdentityId].filter((id): id is string => typeof id === 'string')
  for (const candidateId of candidateIds) {
    const { data, error } = await client
      .from('channel_identities')
      .select('*')
      .eq('business_id', businessId)
      .eq('id', candidateId)
      .maybeSingle()
    if (error) {
      logger.error('Inbox identity lookup failed', { businessId, error: error.message })
      throw error
    }
    if (data) return data as Row
  }
  return null
}

async function loadConnectionState(
  client: ChannelDb,
  businessId: string,
  connectionId: string | null,
): Promise<InboxChannelState> {
  const fallback: InboxChannelState = {
    connectionStatus: 'disconnected',
    healthStatus: 'unknown',
    inboundEnabled: true,
    outboundEnabled: true,
    connectedAt: null,
  }
  if (!connectionId) return fallback
  const { data, error } = await client
    .from('channel_connections')
    .select('*')
    .eq('business_id', businessId)
    .eq('id', connectionId)
    .maybeSingle()
  if (error) {
    logger.error('Inbox connection lookup failed', { businessId, error: error.message })
    throw error
  }
  const row = data as Row | null
  if (!row) return fallback
  return {
    connectionStatus: (row.status as ChannelConnectionStatus) ?? 'disconnected',
    healthStatus: (row.health_status as ChannelHealthStatus) ?? 'unknown',
    inboundEnabled: (row.inbound_enabled as boolean | null) ?? true,
    outboundEnabled: (row.outbound_enabled as boolean | null) ?? true,
    connectedAt: (row.connected_at as string | null) ?? null,
  }
}

/** Build the merged, time-ordered message thread for a conversation. */
function buildThread(
  conversationId: string,
  contact: InboxContact,
  inboundRows: Row[],
  outboundRows: Row[],
): InboxMessage[] {
  const thread: InboxMessage[] = []
  for (const row of inboundRows) {
    thread.push({
      messageId: row.id as string,
      conversationId,
      direction: 'inbound',
      source: 'channel',
      text: (row.text as string | null) ?? null,
      messageType: (row.message_type as string) ?? 'text',
      createdAt: (row.created_at as string) ?? '',
      sender: contact.displayName,
      deliveryStatus: null,
      deliveryError: null,
      deliveryErrorCode: null,
      deliveryRetryable: null,
    })
  }
  for (const row of outboundRows) {
    const source = row.source === 'operator' ? 'operator' : 'assistant'
    thread.push({
      messageId: row.id as string,
      conversationId,
      direction: 'outbound',
      source,
      text: (row.text as string | null) ?? null,
      messageType: (row.message_type as string) ?? 'text',
      createdAt: (row.created_at as string) ?? '',
      sender: null,
      deliveryStatus: mapDeliveryStatus(row.status),
      deliveryError: safeDeliveryError(row.last_error),
      deliveryErrorCode: safeDeliveryErrorCode(row.last_error),
      deliveryRetryable: safeDeliveryRetryable(row.last_error),
    })
  }
  thread.sort((a, b) => {
    if (a.createdAt === b.createdAt) return 0
    return a.createdAt < b.createdAt ? -1 : 1
  })
  return thread
}

/** Latest message across the inbound + outbound sets (each sorted desc). */
function latestOf(
  inboundDesc: Row[],
  outboundDesc: Row[],
): { row: Row; direction: ChannelMessageDirection; deliveryStatus: InboxDeliveryStatus | null; deliveryErrorCode: string | null; deliveryRetryable: boolean | null } | null {
  const inboundHead = inboundDesc[0]
  const outboundHead = outboundDesc[0]
  if (!inboundHead && !outboundHead) return null
  if (!inboundHead) {
    return {
      row: outboundHead,
      direction: 'outbound',
      deliveryStatus: mapDeliveryStatus(outboundHead.status),
      deliveryErrorCode: safeDeliveryErrorCode(outboundHead.last_error),
      deliveryRetryable: safeDeliveryRetryable(outboundHead.last_error),
    }
  }
  if (!outboundHead) {
    return { row: inboundHead, direction: 'inbound', deliveryStatus: null, deliveryErrorCode: null, deliveryRetryable: null }
  }
  const inboundAt = inboundHead.created_at as string | undefined
  const outboundAt = outboundHead.created_at as string | undefined
  if (isAfter(outboundAt, inboundAt)) {
    return {
      row: outboundHead,
      direction: 'outbound',
      deliveryStatus: mapDeliveryStatus(outboundHead.status),
      deliveryErrorCode: safeDeliveryErrorCode(outboundHead.last_error),
      deliveryRetryable: safeDeliveryRetryable(outboundHead.last_error),
    }
  }
  return { row: inboundHead, direction: 'inbound', deliveryStatus: null, deliveryErrorCode: null, deliveryRetryable: null }
}

function unreadState(readAt: string | null, inboundRows: Row[]): { unread: boolean; unreadCount: number } {
  if (inboundRows.length === 0) return { unread: false, unreadCount: 0 }
  let count = 0
  for (const row of inboundRows) {
    if (readAt === null || isAfter(row.created_at as string | undefined, readAt)) {
      count += 1
    }
  }
  return { unread: count > 0, unreadCount: count }
}

/**
 * Conversation list for the unified inbox. Business-scoped, safe-DTO output,
 * bounded row scans (approximate under very large volumes). Filters are
 * applied over the materialized rows: channel, status, read state, and a plain
 * text search over contact / title / latest message.
 */
export async function listChannelConversations(
  client: ChannelDb,
  businessId: string,
  input: InboxListInput = {},
): Promise<{ items: InboxConversationListItem[]; total: number }> {
  const [conversationResult, inboundResult, outboundResult, identityResult, customerResult] = await Promise.all([
    client.from('ai_conversations').select('*').eq('business_id', businessId).order('updated_at', { ascending: false }).limit(INBOX_ROW_CAP),
    client.from('channel_messages').select('*').eq('business_id', businessId).order('created_at', { ascending: false }).limit(INBOX_ROW_CAP),
    client.from('channel_outbound_messages').select('*').eq('business_id', businessId).order('created_at', { ascending: false }).limit(INBOX_ROW_CAP),
    client.from('channel_identities').select('*').eq('business_id', businessId).limit(INBOX_ROW_CAP),
    client.from('customers').select('id, name').eq('business_id', businessId).limit(INBOX_ROW_CAP),
  ])

  for (const [label, result] of [
    ['conversations', conversationResult],
    ['channel messages', inboundResult],
    ['outbound messages', outboundResult],
    ['identities', identityResult],
    ['customers', customerResult],
  ] as const) {
    if (result.error) {
      logger.error('Inbox list failed', { businessId, table: label, error: result.error.message })
      throw result.error
    }
  }

  const conversationRows = (conversationResult.data as Row[] | null) ?? []
  const inboundRows = (inboundResult.data as Row[] | null) ?? []
  const outboundRows = (outboundResult.data as Row[] | null) ?? []
  const identityRows = (identityResult.data as Row[] | null) ?? []
  const customerRows = (customerResult.data as Row[] | null) ?? []

  const identityById = new Map<string, Row>()
  for (const row of identityRows) identityById.set(row.id as string, row)
  const customerNameById = new Map<string, string>()
  for (const row of customerRows) customerNameById.set(row.id as string, (row.name as string | null) ?? '')

  const inboundByConversation = new Map<string, Row[]>()
  const outboundByConversation = new Map<string, Row[]>()
  const activeConversationIds = new Set<string>()
  for (const row of inboundRows) {
    const conversationId = row.conversation_id as string | null
    if (!conversationId) continue
    activeConversationIds.add(conversationId)
    const list = inboundByConversation.get(conversationId) ?? []
    list.push(row)
    inboundByConversation.set(conversationId, list)
  }
  for (const row of outboundRows) {
    const conversationId = row.conversation_id as string | null
    if (!conversationId) continue
    activeConversationIds.add(conversationId)
    const list = outboundByConversation.get(conversationId) ?? []
    list.push(row)
    outboundByConversation.set(conversationId, list)
  }

  const items: InboxConversationListItem[] = []
  for (const conversation of conversationRows) {
    const conversationId = conversation.id as string
    if (!activeConversationIds.has(conversationId)) continue

    const inboundDesc = inboundByConversation.get(conversationId) ?? []
    const outboundDesc = outboundByConversation.get(conversationId) ?? []
    const keyedIdentityId = parseIdentityIdFromExternalId(conversation.external_id as string | null)
    const fallbackIdentityId = (inboundDesc[0]?.channel_identity_id as string | null) ?? null
    const identity = keyedIdentityId
      ? (identityById.get(keyedIdentityId) ?? null)
      : fallbackIdentityId
        ? (identityById.get(fallbackIdentityId) ?? null)
        : null
    const customerName = identity ? (customerNameById.get(identity.customer_id as string) ?? null) : null
    const contact = toInboxContact(identity, customerName)
    const readAt = (conversation.read_at as string | null) ?? null
    const read = unreadState(readAt, inboundDesc)

    const latest = latestOf(inboundDesc, outboundDesc)
    const lastInboundAt = inboundDesc[0]?.created_at as string | undefined
    const lastOutboundAt = outboundDesc[0]?.created_at as string | undefined

    const item: InboxConversationListItem = {
      conversationId,
      channel: (conversation.channel as ChannelType) ?? 'web',
      status: (conversation.status as string) ?? 'open',
      title: (conversation.title as string | null) ?? null,
      contact,
      assignedTo: (conversation.assigned_to as string | null) ?? null,
      assignedAt: (conversation.assigned_at as string | null) ?? null,
      unread: read.unread,
      unreadCount: read.unreadCount,
      messageCount: inboundDesc.length + outboundDesc.length,
      latestMessage: latest
        ? {
            text: (latest.row.text as string | null) ?? null,
            direction: latest.direction,
            createdAt: (latest.row.created_at as string) ?? '',
            messageType: (latest.row.message_type as ChannelMessageType) ?? 'text',
            deliveryStatus: latest.deliveryStatus,
            deliveryErrorCode: latest.deliveryErrorCode,
            deliveryRetryable: latest.deliveryRetryable,
          }
        : null,
      lastActivityAt: isAfter(lastOutboundAt, lastInboundAt) ? (lastOutboundAt as string) : (lastInboundAt as string),
    }
    items.push(item)
  }

  let filtered = items
  if (input.channel) filtered = filtered.filter((item) => item.channel === input.channel)
  if (input.status) filtered = filtered.filter((item) => item.status === input.status)
  if (input.assigned_to !== undefined) {
    if (input.assigned_to === null) {
      filtered = filtered.filter((item) => item.assignedTo === null)
    } else {
      filtered = filtered.filter((item) => item.assignedTo === input.assigned_to)
    }
  }
  if (input.unread !== undefined) filtered = filtered.filter((item) => item.unread === input.unread)

  if (input.search && input.search.trim().length > 0) {
    const term = input.search.trim().toLowerCase()
    filtered = filtered.filter((item) => {
      const haystack = [
        item.title,
        item.contact.displayName,
        item.contact.customerName,
        item.latestMessage?.text,
      ]
        .filter((part): part is string => typeof part === 'string' && part.length > 0)
        .join(' ')
        .toLowerCase()
      return haystack.includes(term)
    })
  }

  filtered.sort((a, b) => (a.lastActivityAt === b.lastActivityAt ? 0 : a.lastActivityAt < b.lastActivityAt ? 1 : -1))

  const total = filtered.length
  const page = input.page ?? 1
  const pageSize = input.pageSize ?? 25
  const offset = (page - 1) * pageSize
  return { items: filtered.slice(offset, offset + pageSize), total }
}

/**
 * Conversation detail with its full message thread. Returns null when the
 * conversation does not belong to the business (or does not exist) so the
 * route can 404 without leaking cross-tenant existence.
 */
export async function getChannelConversation(
  client: ChannelDb,
  businessId: string,
  conversationId: string,
): Promise<InboxConversationDetail | null> {
  const conversationResult = await client
    .from('ai_conversations')
    .select('*')
    .eq('business_id', businessId)
    .eq('id', conversationId)
    .maybeSingle()
  if (conversationResult.error) {
    logger.error('Inbox conversation lookup failed', { businessId, error: conversationResult.error.message })
    throw conversationResult.error
  }
  const conversation = conversationResult.data as Row | null
  if (!conversation) return null

  const [inboundResult, outboundResult] = await Promise.all([
    client
      .from('channel_messages')
      .select('*')
      .eq('business_id', businessId)
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true })
      .limit(INBOX_MESSAGE_CAP),
    client
      .from('channel_outbound_messages')
      .select('*')
      .eq('business_id', businessId)
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true })
      .limit(INBOX_MESSAGE_CAP),
  ])
  for (const [label, result] of [
    ['messages', inboundResult],
    ['outbound', outboundResult],
  ] as const) {
    if (result.error) {
      logger.error('Inbox thread fetch failed', { businessId, table: label, error: result.error.message })
      throw result.error
    }
  }

  const inboundRows = (inboundResult.data as Row[] | null) ?? []
  const outboundRows = (outboundResult.data as Row[] | null) ?? []
  const fallbackIdentityId = (inboundRows[inboundRows.length - 1]?.channel_identity_id as string | null) ?? null
  const identity = await resolveConversationIdentity(client, businessId, conversation, fallbackIdentityId)
  const customerName = await getCustomerName(client, businessId, identity ? (identity.customer_id as string | null) : null)
  const contact = toInboxContact(identity, customerName)
  const channelState = await loadConnectionState(
    client,
    businessId,
    identity ? (identity.channel_connection_id as string | null) : null,
  )

  const readAt = (conversation.read_at as string | null) ?? null
  const read = unreadState(readAt, inboundRows)
  const messages = buildThread(conversationId, contact, inboundRows, outboundRows)

  return {
    conversationId,
    channel: (conversation.channel as ChannelType) ?? 'web',
    status: (conversation.status as string) ?? 'open',
    title: (conversation.title as string | null) ?? null,
    createdAt: (conversation.created_at as string) ?? '',
    updatedAt: (conversation.updated_at as string) ?? '',
    contact,
    channelState,
    unread: read.unread,
    unreadCount: read.unreadCount,
    messages,
  }
}

async function assertConversationOwned(client: ChannelDb, businessId: string, conversationId: string): Promise<Row> {
  const { data, error } = await client
    .from('ai_conversations')
    .select('id, channel')
    .eq('business_id', businessId)
    .eq('id', conversationId)
    .maybeSingle()
  if (error) {
    logger.error('Inbox conversation ownership check failed', { businessId, error: error.message })
    throw error
  }
  if (!data) {
    throw new ChannelConversationError('Channel conversation not found.')
  }
  return data as Row
}

/** Mark a conversation read at the conversation level (tenant-isolated). */
export async function markConversationRead(
  client: ChannelDb,
  admin: ChannelDb,
  businessId: string,
  conversationId: string,
  actor: string | null,
): Promise<void> {
  const conversation = await assertConversationOwned(client, businessId, conversationId)
  const { error } = await client
    .from('ai_conversations')
    .update({ read_at: new Date().toISOString() })
    .eq('business_id', businessId)
    .eq('id', conversationId)
  if (error) {
    logger.error('Inbox mark-read failed', { businessId, error: error.message })
    throw error
  }
  await logChannelEvent(admin, {
    businessId,
    channel: (conversation.channel as ChannelType) ?? 'web',
    action: CHANNEL_AUDIT_EVENTS.conversationRead,
    actor,
    metadata: { conversationId },
  })
}

/** Mark a conversation unread (read_at reset to null). */
export async function markConversationUnread(
  client: ChannelDb,
  admin: ChannelDb,
  businessId: string,
  conversationId: string,
  actor: string | null,
): Promise<void> {
  const conversation = await assertConversationOwned(client, businessId, conversationId)
  const { error } = await client
    .from('ai_conversations')
    .update({ read_at: null })
    .eq('business_id', businessId)
    .eq('id', conversationId)
  if (error) {
    logger.error('Inbox mark-unread failed', { businessId, error: error.message })
    throw error
  }
  await logChannelEvent(admin, {
    businessId,
    channel: (conversation.channel as ChannelType) ?? 'web',
    action: CHANNEL_AUDIT_EVENTS.conversationUnread,
    actor,
    metadata: { conversationId },
  })
}

/**
 * Send an operator message through the EXISTING outbound pipeline. Guards fail
 * closed in this order: conversation owned, recipient resolved, channel
 * connected, outbound enabled. The message is enqueued with a client-supplied
 * idempotency key so a retried send reports 'duplicate' instead of
 * double-delivering.
 */
export async function sendOperatorChannelMessage(
  client: ChannelDb,
  admin: ChannelDb,
  businessId: string,
  conversationId: string,
  input: InboxOperatorSendInput,
  _actor: string | null,
): Promise<InboxOperatorSendResult> {
  const conversation = await assertConversationOwned(client, businessId, conversationId)
  const channel = (conversation.channel as ChannelType) ?? 'web'

  if (channel === 'web') {
    throw new ChannelInputError('Operator messages can only be sent to connected channels.')
  }

  const text = input.text.trim()
  if (text.length === 0) {
    throw new ChannelInputError('Message cannot be empty.')
  }
  if (text.length > MAX_MESSAGE_TEXT_LENGTH) {
    throw new ChannelInputError(`Message must be at most ${MAX_MESSAGE_TEXT_LENGTH} characters.`)
  }

  const latestInbound = await client
    .from('channel_messages')
    .select('channel_identity_id')
    .eq('business_id', businessId)
    .eq('conversation_id', conversationId)
    .eq('direction', 'inbound')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (latestInbound.error) {
    logger.error('Inbox send identity lookup failed', { businessId, error: latestInbound.error.message })
    throw latestInbound.error
  }
  const fallbackIdentityId = (latestInbound.data?.channel_identity_id as string | null) ?? null

  const identity = await resolveConversationIdentity(client, businessId, conversation, fallbackIdentityId)
  if (!identity) {
    throw new ChannelInputError('No recipient is linked to this conversation.')
  }

  const connectionId = identity.channel_connection_id as string | null
  if (!connectionId) {
    throw new ChannelDisabledError('No channel connection is linked to this conversation.')
  }

  const connectionResult = await client
    .from('channel_connections')
    .select('*')
    .eq('business_id', businessId)
    .eq('id', connectionId)
    .maybeSingle()
  if (connectionResult.error) {
    logger.error('Inbox send connection lookup failed', { businessId, error: connectionResult.error.message })
    throw connectionResult.error
  }
  const connection = connectionResult.data as Row | null
  if (!connection) {
    throw new ChannelDisabledError('The channel for this conversation is not configured.')
  }
  if (connection.channel !== channel) {
    throw new ChannelDisabledError('The channel for this conversation does not match its connection.')
  }
  if (connection.enabled !== true) {
    throw new ChannelDisabledError('The channel for this conversation is disabled.')
  }
  if (connection.status !== 'connected') {
    throw new ChannelDisabledError('The channel for this conversation is not connected.')
  }
  if (connection.outbound_enabled === false) {
    throw new ChannelDisabledError('Outbound messaging is disabled for this channel.')
  }

  const enqueue = await enqueueOperatorChannelOutbound(admin, {
    businessId,
    channelConnectionId: connectionId,
    channel,
    channelIdentityId: String(identity.id),
    conversationId,
    clientMessageId: input.clientMessageId,
    messageType: 'text',
    text,
  })

  if (enqueue.status === 'skipped') {
    throw new ChannelInputError('Recipient is unavailable for this conversation.')
  }
  if (enqueue.status === 'queued') {
    scheduleChannelOutboundProcessing(admin, businessId, channel)
  }
  return enqueue
}
