/**
 * Phase 10 — Conversation event emission for automation engine integration.
 *
 * Builds on the existing automation dispatch pattern from Phase 9.
 * Uses fire-and-forget dispatch to avoid blocking the conversation path.
 *
 * Event types emitted:
 *   - conversation.created   → triggered when a new conversation is opened
 *   - conversation.updated   → triggered on status/title/assignment changes
 *   - conversation.escalated → triggered when status transitions to 'escalated'
 *   - conversation.resolved  → triggered when status transitions to 'resolved'
 *   - conversation.assigned  → triggered when assigned_to changes
 *   - message.received       → triggered when an inbound message is ingested
 *   - message.sent           → triggered when an outbound message is delivered
 */

import { logger } from '@/lib/logger'

import type { ConversationEvent, ConversationEventType } from './types'

// ---------------------------------------------------------------------------
// Event bus (in-process, no external queue dependency)
// ---------------------------------------------------------------------------

type ConversationEventHandler = (event: ConversationEvent) => void | Promise<void>

const handlers: ConversationEventHandler[] = []

/**
 * Register a listener for conversation events.
 * Returns an unsubscribe function.
 */
export function onConversationEvent(handler: ConversationEventHandler): () => void {
  handlers.push(handler)
  return () => {
    const idx = handlers.indexOf(handler)
    if (idx >= 0) handlers.splice(idx, 1)
  }
}

/**
 * Emit a conversation event to all registered handlers.
 * Errors in handlers are logged but do not propagate.
 */
export function emitConversationEvent(event: ConversationEvent): void {
  for (const handler of handlers) {
    try {
      const result = handler(event)
      if (result instanceof Promise) {
        result.catch((err) => {
          logger.error('Conversation event handler error (async)', { eventType: event.type, error: err instanceof Error ? err.message : String(err) })
        })
      }
    } catch (err) {
      logger.error('Conversation event handler error', { eventType: event.type, error: err instanceof Error ? err.message : String(err) })
    }
  }
}

// ---------------------------------------------------------------------------
// Dispatch hook (integration with Phase 9 automation engine)
// ---------------------------------------------------------------------------

/**
 * Dispatch a conversation event to the automation engine via fire-and-forget.
 * This wraps emitConversationEvent with the automation dispatch pipeline.
 *
 * The automation engine can react to:
 *   - conversation.created  → send welcome message, assign round-robin
 *   - conversation.escalated → notify manager, create escalation run
 *   - conversation.resolved → send satisfaction survey, update metrics
 *   - message.received      → auto-reply, classify intent, route to agent
 *   - message.sent          → update delivery metrics
 */
export function dispatchConversationAutomation(event: ConversationEvent): void {
  // Emit to in-process event bus
  emitConversationEvent(event)

  // Optionally dispatch to Phase 9 automation engine if available
  try {
    // Dynamic import to avoid circular dependency; automation may not be loaded
    import('@/lib/automation/dispatch-hook').then(({ dispatchAutomationEvent }) => {
      dispatchAutomationEvent({
        supabase: null, // will be resolved by the automation engine internally
        businessId: event.businessId,
        triggerType: event.type as any,
        entityId: event.conversationId,
        entityType: 'conversation',
        context: event.context,
      })
    }).catch(() => {
      // Automation engine not available — silently skip
    })
  } catch {
    // Module not loaded — silently skip
  }
}

// ---------------------------------------------------------------------------
// Helper: build event from DB row
// ---------------------------------------------------------------------------

export function buildConversationEvent(
  type: ConversationEventType,
  row: Record<string, unknown>,
  context: Record<string, unknown> = {},
): ConversationEvent {
  return {
    type,
    businessId: row.business_id as string,
    conversationId: row.id as string,
    customerId: (row.customer_id as string | null) ?? null,
    channel: row.channel as string,
    context,
  }
}
