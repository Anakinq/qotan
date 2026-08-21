/**
 * Phase 10 — Conversation Engine error classes.
 *
 * Follows the same AppError pattern from lib/errors.ts.
 */

import { AppError } from '@/lib/errors'

export class ConversationStateError extends AppError {
  constructor(from: string, to: string) {
    super(`Invalid conversation transition: ${from} -> ${to}`, {
      statusCode: 409,
      code: 'CONVERSATION_INVALID_TRANSITION',
    })
  }
}

export class ConversationNotFoundError extends AppError {
  constructor(conversationId?: string) {
    super(conversationId ? `Conversation not found: ${conversationId}` : 'Conversation not found', {
      statusCode: 404,
      code: 'CONVERSATION_NOT_FOUND',
    })
  }
}

export class ConversationAccessError extends AppError {
  constructor() {
    super('Conversation access denied', {
      statusCode: 403,
      code: 'CONVERSATION_ACCESS_DENIED',
    })
  }
}

export class ConversationAssignmentError extends AppError {
  constructor(message: string) {
    super(message, {
      statusCode: 400,
      code: 'CONVERSATION_ASSIGNMENT_ERROR',
    })
  }
}
