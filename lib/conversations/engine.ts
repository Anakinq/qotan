/**
 * Phase 10 — Conversation Engine core operations.
 *
 * Centralizes all conversation lifecycle management:
 *   - Creating conversations
 *   - Resolving conversations (deterministic identity mapping)
 *   - Updating status (lifecycle transitions)
 *   - Assigning/unassigning staff
 *   - Emitting events for automation triggers
 *
 * Builds on top of existing ai_conversations infrastructure.
 * Does NOT duplicate channel identity, inbox, or message persistence.
 */

import { logger } from '@/lib/logger'
import type { ChannelDb } from '@/lib/channels/types'
import {
  CONVERSATION_TRANSITIONS,
  type ConversationStatus,
  type ConversationEventType,
  type ConversationEvent,
  type CreateConversationInput,
  type ConversationDetail,
  type ConversationMessage,
} from './types'
import {
  ConversationStateError,
  ConversationNotFoundError,
  ConversationAssignmentError,
} from './errors'
import { emitConversationEvent } from './events'

// ---------------------------------------------------------------------------
// Status transitions
// ---------------------------------------------------------------------------

/**
 * Assert that a status transition is allowed.
 * Throws ConversationStateError if the transition is invalid.
 */
export function assertConversationTransition(from: ConversationStatus, to: ConversationStatus): void {
  const allowed = CONVERSATION_TRANSITIONS[from]
  if (!allowed || !(allowed as readonly ConversationStatus[]).includes(to)) {
    throw new ConversationStateError(from, to)
  }
}

// ---------------------------------------------------------------------------
// Conversation CRUD
// ---------------------------------------------------------------------------

/**
 * Create a new conversation.
 * Uses deterministic external_id key when channelIdentityId is provided.
 * Returns the conversation ID.
 */
export async function createConversation(
  supabase: ChannelDb,
  input: CreateConversationInput,
): Promise<string> {
  const { businessId, channel, customerId, title, externalId } = input

  const { data, error } = await supabase
    .from('ai_conversations')
    .insert({
      business_id: businessId,
      channel,
      customer_id: customerId ?? null,
      title: title ?? `${channel} conversation`,
      external_id: externalId ?? null,
      status: 'open',
    })
    .select('id')
    .single()

  if (error || !data) {
    logger.error('Failed to create conversation', { businessId, channel, error: error?.message })
    throw new Error(`Failed to create conversation: ${error?.message ?? 'unknown'}`)
  }

  const conversationId = data.id as string

  // Emit conversation.created event for automation triggers
  emitConversationEvent({
    type: 'conversation.created',
    businessId,
    conversationId,
    customerId: customerId ?? null,
    channel,
    context: { title: title ?? `${channel} conversation` },
  })

  return conversationId
}

/**
 * Get a conversation by ID, scoped to business.
 * Returns null if not found or cross-tenant.
 */
export async function getConversation(
  supabase: ChannelDb,
  businessId: string,
  conversationId: string,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabase
    .from('ai_conversations')
    .select('*')
    .eq('id', conversationId)
    .eq('business_id', businessId)
    .single()

  if (error || !data) return null
  return data as Record<string, unknown>
}

/**
 * Update conversation status with lifecycle validation.
 * Emits appropriate events for automation triggers.
 */
export async function updateConversationStatus(
  supabase: ChannelDb,
  businessId: string,
  conversationId: string,
  newStatus: ConversationStatus,
  actor?: string,
): Promise<void> {
  const conversation = await getConversation(supabase, businessId, conversationId)
  if (!conversation) throw new ConversationNotFoundError(conversationId)

  const currentStatus = conversation.status as ConversationStatus
  assertConversationTransition(currentStatus, newStatus)

  const { error } = await supabase
    .from('ai_conversations')
    .update({ status: newStatus })
    .eq('id', conversationId)
    .eq('business_id', businessId)

  if (error) {
    logger.error('Failed to update conversation status', { conversationId, newStatus, error: error.message })
    throw new Error(`Failed to update conversation status: ${error.message}`)
  }

  // Emit lifecycle events for automation triggers
  if (newStatus === 'escalated') {
    emitConversationEvent({
      type: 'conversation.escalated',
      businessId,
      conversationId,
      customerId: conversation.customer_id as string | null,
      channel: conversation.channel as string,
      context: { from: currentStatus, actor },
    })
  } else if (newStatus === 'resolved') {
    emitConversationEvent({
      type: 'conversation.resolved',
      businessId,
      conversationId,
      customerId: conversation.customer_id as string | null,
      channel: conversation.channel as string,
      context: { from: currentStatus, actor },
    })
  } else {
    emitConversationEvent({
      type: 'conversation.updated',
      businessId,
      conversationId,
      customerId: conversation.customer_id as string | null,
      channel: conversation.channel as string,
      context: { from: currentStatus, to: newStatus, actor },
    })
  }
}

/**
 * Assign a conversation to a staff member.
 * Emits conversation.assigned event for automation triggers.
 */
export async function assignConversation(
  supabase: ChannelDb,
  businessId: string,
  conversationId: string,
  staffUserId: string,
): Promise<void> {
  const conversation = await getConversation(supabase, businessId, conversationId)
  if (!conversation) throw new ConversationNotFoundError(conversationId)

  const { error } = await supabase
    .from('ai_conversations')
    .update({
      assigned_to: staffUserId,
      assigned_at: new Date().toISOString(),
    })
    .eq('id', conversationId)
    .eq('business_id', businessId)

  if (error) {
    logger.error('Failed to assign conversation', { conversationId, staffUserId, error: error.message })
    throw new Error(`Failed to assign conversation: ${error.message}`)
  }

  // Emit conversation.assigned event for automation triggers
  emitConversationEvent({
    type: 'conversation.assigned',
    businessId,
    conversationId,
    customerId: conversation.customer_id as string | null,
    channel: conversation.channel as string,
    context: {
      assignedTo: staffUserId,
      previousAssignedTo: conversation.assigned_to as string | null,
    },
  })
}

/**
 * Unassign a conversation from its current staff member.
 */
export async function unassignConversation(
  supabase: ChannelDb,
  businessId: string,
  conversationId: string,
): Promise<void> {
  const conversation = await getConversation(supabase, businessId, conversationId)
  if (!conversation) throw new ConversationNotFoundError(conversationId)

  if (!conversation.assigned_to) {
    throw new ConversationAssignmentError('Conversation is not currently assigned')
  }

  const { error } = await supabase
    .from('ai_conversations')
    .update({
      assigned_to: null,
      assigned_at: null,
    })
    .eq('id', conversationId)
    .eq('business_id', businessId)

  if (error) {
    logger.error('Failed to unassign conversation', { conversationId, error: error.message })
    throw new Error(`Failed to unassign conversation: ${error.message}`)
  }
}

// ---------------------------------------------------------------------------
// Message tracking (event emission, not message persistence)
// ---------------------------------------------------------------------------

/**
 * Emit a message.received event for automation triggers.
 * Called by the channel ingress pipeline after a message is persisted.
 * Does NOT create the message — that's handled by channel_messages.
 */
export function emitMessageReceived(params: {
  businessId: string
  conversationId: string
  customerId: string | null
  channel: string
  messageId: string
  messageType: string
  textPreview?: string
}): void {
  emitConversationEvent({
    type: 'message.received',
    businessId: params.businessId,
    conversationId: params.conversationId,
    customerId: params.customerId,
    channel: params.channel,
    context: {
      messageId: params.messageId,
      messageType: params.messageType,
      textPreview: params.textPreview?.slice(0, 200) ?? null,
    },
  })
}

/**
 * Emit a message.sent event for automation triggers.
 * Called after outbound delivery is confirmed.
 */
export function emitMessageSent(params: {
  businessId: string
  conversationId: string
  customerId: string | null
  channel: string
  messageId: string
  source: 'assistant' | 'operator'
}): void {
  emitConversationEvent({
    type: 'message.sent',
    businessId: params.businessId,
    conversationId: params.conversationId,
    customerId: params.customerId,
    channel: params.channel,
    context: {
      messageId: params.messageId,
      source: params.source,
    },
  })
}

// ---------------------------------------------------------------------------
// Conversation detail loading
// ---------------------------------------------------------------------------

/**
 * Load full conversation detail with messages.
 * Used by the conversation API and dashboard.
 */
export async function loadConversationDetail(
  supabase: ChannelDb,
  businessId: string,
  conversationId: string,
): Promise<ConversationDetail | null> {
  const conversation = await getConversation(supabase, businessId, conversationId)
  if (!conversation) return null

  // Load inbound messages
  const { data: inboundRows } = await supabase
    .from('channel_messages')
    .select('id, conversation_id, text, message_type, direction, created_at')
    .eq('business_id', businessId)
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true })
    .limit(500)

  // Load outbound messages
  const { data: outboundRows } = await supabase
    .from('channel_outbound_messages')
    .select('id, conversation_id, text, message_type, source, status, created_at')
    .eq('business_id', businessId)
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true })
    .limit(500)

  // Merge and sort messages
  const messages: ConversationMessage[] = []

  for (const row of (inboundRows ?? []) as Record<string, unknown>[]) {
    messages.push({
      id: row.id as string,
      conversationId: row.conversation_id as string,
      direction: 'inbound',
      source: 'customer',
      text: row.text as string | null,
      messageType: row.message_type as string,
      createdAt: row.created_at as string,
      senderName: null,
    })
  }

  for (const row of (outboundRows ?? []) as Record<string, unknown>[]) {
    messages.push({
      id: row.id as string,
      conversationId: row.conversation_id as string,
      direction: 'outbound',
      source: (row.source as string) === 'operator' ? 'operator' : 'assistant',
      text: row.text as string | null,
      messageType: row.message_type as string,
      createdAt: row.created_at as string,
      senderName: null,
    })
  }

  messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt))

  // Compute unread count
  const readAt = conversation.read_at as string | null
  const inboundCount = (inboundRows ?? []).length
  let unreadCount = 0
  if (!readAt) {
    unreadCount = inboundCount
  } else {
    for (const row of (inboundRows ?? []) as Record<string, unknown>[]) {
      if ((row.created_at as string) > readAt) unreadCount++
    }
  }

  return {
    id: conversation.id as string,
    businessId: conversation.business_id as string,
    customerId: conversation.customer_id as string | null,
    customerName: null, // caller can resolve separately
    channel: conversation.channel as string,
    status: conversation.status as ConversationStatus,
    title: conversation.title as string | null,
    assignedTo: conversation.assigned_to as string | null,
    assignedAt: conversation.assigned_at as string | null,
    readAt: conversation.read_at as string | null,
    lastActivityAt: messages.length > 0 ? messages[messages.length - 1].createdAt : (conversation.updated_at as string),
    unreadCount,
    messageCount: messages.length,
    createdAt: conversation.created_at as string,
    updatedAt: conversation.updated_at as string,
    messages,
  }
}
