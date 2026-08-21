/**
 * Phase 10 — Conversation Engine types.
 *
 * Centralizes all type definitions for the conversation engine.
 * Builds on top of existing channel infrastructure without duplication.
 */

// ---------------------------------------------------------------------------
// Conversation lifecycle
// ---------------------------------------------------------------------------

/** Allowed conversation statuses (matches DB CHECK constraint after 019 migration) */
export type ConversationStatus =
  | 'open'
  | 'closed'
  | 'waiting_for_customer'
  | 'waiting_for_business'
  | 'escalated'
  | 'resolved'

/** Valid status transitions. Key = current status, value = set of allowed next statuses */
export const CONVERSATION_TRANSITIONS: Record<ConversationStatus, readonly ConversationStatus[]> = {
  open:                  ['waiting_for_customer', 'waiting_for_business', 'escalated', 'resolved', 'closed'],
  waiting_for_customer:  ['open', 'escalated', 'resolved', 'closed'],
  waiting_for_business:  ['open', 'escalated', 'resolved', 'closed'],
  escalated:             ['open', 'waiting_for_business', 'resolved', 'closed'],
  resolved:              ['closed', 'open'],
  closed:                ['open'],
} as const

// ---------------------------------------------------------------------------
// Conversation events (for automation engine integration)
// ---------------------------------------------------------------------------

export type ConversationEventType =
  | 'conversation.created'
  | 'conversation.updated'
  | 'conversation.escalated'
  | 'conversation.resolved'
  | 'conversation.assigned'
  | 'message.received'
  | 'message.sent'

export interface ConversationEvent {
  type: ConversationEventType
  businessId: string
  conversationId: string
  customerId: string | null
  channel: string
  context: Record<string, unknown>
}

// ---------------------------------------------------------------------------
// Conversation creation
// ---------------------------------------------------------------------------

export interface CreateConversationInput {
  businessId: string
  channel: string
  customerId?: string | null
  title?: string
  externalId?: string
  metadata?: Record<string, unknown>
}

// ---------------------------------------------------------------------------
// Conversation update
// ---------------------------------------------------------------------------

export interface UpdateConversationInput {
  status?: ConversationStatus
  title?: string
  assignedTo?: string | null
}

// ---------------------------------------------------------------------------
// Conversation query
// ---------------------------------------------------------------------------

export interface ConversationListInput {
  channel?: string
  status?: ConversationStatus | ConversationStatus[]
  assignedTo?: string | null
  unread?: boolean
  search?: string
  page?: number
  pageSize?: number
}

// ---------------------------------------------------------------------------
// Conversation detail
// ---------------------------------------------------------------------------

export interface ConversationSummary {
  id: string
  businessId: string
  customerId: string | null
  customerName: string | null
  channel: string
  status: ConversationStatus
  title: string | null
  assignedTo: string | null
  assignedAt: string | null
  readAt: string | null
  lastActivityAt: string | null
  unreadCount: number
  messageCount: number
  createdAt: string
  updatedAt: string
}

export interface ConversationMessage {
  id: string
  conversationId: string
  direction: 'inbound' | 'outbound'
  source: 'customer' | 'assistant' | 'operator' | 'system'
  text: string | null
  messageType: string
  createdAt: string
  senderName: string | null
}

export interface ConversationDetail extends ConversationSummary {
  messages: ConversationMessage[]
}
