/**
 * Phase 10 — Conversation Engine unit tests.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

import {
  assertConversationTransition,
} from './engine'
import { emitConversationEvent, onConversationEvent } from './events'
import { CONVERSATION_TRANSITIONS } from './types'
import type { ConversationEvent, ConversationStatus } from './types'
import {
  ConversationStateError,
  ConversationNotFoundError,
  ConversationAssignmentError,
  ConversationAccessError,
} from './errors'

// ---------------------------------------------------------------------------
// assertConversationTransition
// ---------------------------------------------------------------------------

describe('assertConversationTransition', () => {
  const validTransitions: [ConversationStatus, ConversationStatus][] = [
    ['open', 'waiting_for_customer'],
    ['open', 'waiting_for_business'],
    ['open', 'escalated'],
    ['open', 'resolved'],
    ['open', 'closed'],
    ['waiting_for_customer', 'open'],
    ['waiting_for_customer', 'escalated'],
    ['waiting_for_customer', 'resolved'],
    ['waiting_for_customer', 'closed'],
    ['waiting_for_business', 'open'],
    ['waiting_for_business', 'escalated'],
    ['waiting_for_business', 'resolved'],
    ['waiting_for_business', 'closed'],
    ['escalated', 'open'],
    ['escalated', 'waiting_for_business'],
    ['escalated', 'resolved'],
    ['escalated', 'closed'],
    ['resolved', 'closed'],
    ['resolved', 'open'],
    ['closed', 'open'],
  ]

  it.each(validTransitions)('allows %s -> %s', (from, to) => {
    expect(() => assertConversationTransition(from, to)).not.toThrow()
  })

  const invalidTransitions: [ConversationStatus, ConversationStatus][] = [
    ['resolved', 'escalated'],
    ['closed', 'escalated'],
    ['closed', 'waiting_for_customer'],
    ['closed', 'waiting_for_business'],
    ['closed', 'resolved'],
  ]

  it.each(invalidTransitions)('rejects %s -> %s', (from, to) => {
    expect(() => assertConversationTransition(from, to)).toThrow(ConversationStateError)
  })

  it('includes the transition info in error message', () => {
    try {
      assertConversationTransition('resolved', 'escalated')
      expect.fail('should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(ConversationStateError)
      expect((err as ConversationStateError).message).toContain('resolved')
      expect((err as ConversationStateError).message).toContain('escalated')
    }
  })
})

// ---------------------------------------------------------------------------
// Event bus
// ---------------------------------------------------------------------------

describe('emitConversationEvent', () => {
  it('calls all registered handlers', () => {
    const events1: ConversationEvent[] = []
    const events2: ConversationEvent[] = []
    const unsub1 = onConversationEvent((e) => { events1.push(e) })
    const unsub2 = onConversationEvent((e) => { events2.push(e) })

    try {
      const event: ConversationEvent = {
        type: 'message.received',
        businessId: 'biz-1',
        conversationId: 'conv-1',
        customerId: 'cust-1',
        channel: 'telegram',
        context: { messageId: 'msg-1' },
      }
      emitConversationEvent(event)

      expect(events1).toHaveLength(1)
      expect(events2).toHaveLength(1)
      expect(events1[0]).toBe(event)
      expect(events2[0]).toBe(event)
    } finally {
      unsub1()
      unsub2()
    }
  })

  it('unsub removes handler', () => {
    const events: ConversationEvent[] = []
    const unsub = onConversationEvent((e) => { events.push(e) })

    unsub()

    emitConversationEvent({
      type: 'conversation.created',
      businessId: 'biz-1',
      conversationId: 'conv-1',
      customerId: null,
      channel: 'web',
      context: {},
    })

    expect(events).toHaveLength(0)
  })

  it('does not throw if handler throws', () => {
    const unsub = onConversationEvent(() => {
      throw new Error('handler error')
    })

    try {
      expect(() =>
        emitConversationEvent({
          type: 'conversation.created',
          businessId: 'biz-1',
          conversationId: 'conv-1',
          customerId: null,
          channel: 'web',
          context: {},
        }),
      ).not.toThrow()
    } finally {
      unsub()
    }
  })

  it('supports async handlers', async () => {
    const events: ConversationEvent[] = []
    const unsub = onConversationEvent(async (e) => {
      events.push(e)
    })

    try {
      emitConversationEvent({
        type: 'conversation.created',
        businessId: 'biz-1',
        conversationId: 'conv-1',
        customerId: null,
        channel: 'web',
        context: {},
      })

      // Async handlers are fire-and-forget; give them a tick
      await new Promise((r) => setTimeout(r, 10))
      expect(events).toHaveLength(1)
    } finally {
      unsub()
    }
  })
})

// ---------------------------------------------------------------------------
// CONVERSATION_TRANSITIONS completeness
// ---------------------------------------------------------------------------

describe('CONVERSATION_TRANSITIONS', () => {
  it('covers all 6 status values', () => {
    const statuses: ConversationStatus[] = [
      'open', 'closed', 'waiting_for_customer', 'waiting_for_business', 'escalated', 'resolved',
    ]
    for (const s of statuses) {
      expect(CONVERSATION_TRANSITIONS[s]).toBeDefined()
      expect(Array.isArray(CONVERSATION_TRANSITIONS[s])).toBe(true)
    }
  })

  it('each transition target is a valid status', () => {
    const validStatuses = new Set<string>([
      'open', 'closed', 'waiting_for_customer', 'waiting_for_business', 'escalated', 'resolved',
    ])
    for (const [from, targets] of Object.entries(CONVERSATION_TRANSITIONS)) {
      expect(validStatuses.has(from)).toBe(true)
      for (const t of targets) {
        expect(validStatuses.has(t as string)).toBe(true)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// Error classes
// ---------------------------------------------------------------------------

describe('ConversationStateError', () => {
  it('has correct code and statusCode', () => {
    const err = new ConversationStateError('open', 'closed')
    expect(err.code).toBe('CONVERSATION_INVALID_TRANSITION')
    expect(err.statusCode).toBe(409)
    expect(err.message).toContain('open')
    expect(err.message).toContain('closed')
  })
})

describe('ConversationNotFoundError', () => {
  it('has correct code and statusCode', () => {
    const err = new ConversationNotFoundError('conv-1')
    expect(err.code).toBe('CONVERSATION_NOT_FOUND')
    expect(err.statusCode).toBe(404)
  })

  it('works without id', () => {
    const err = new ConversationNotFoundError()
    expect(err.code).toBe('CONVERSATION_NOT_FOUND')
    expect(err.statusCode).toBe(404)
  })
})

describe('ConversationAssignmentError', () => {
  it('has correct code and statusCode', () => {
    const err = new ConversationAssignmentError('test')
    expect(err.code).toBe('CONVERSATION_ASSIGNMENT_ERROR')
    expect(err.statusCode).toBe(400)
  })
})

describe('ConversationAccessError', () => {
  it('has correct code and statusCode', () => {
    const err = new ConversationAccessError()
    expect(err.code).toBe('CONVERSATION_ACCESS_DENIED')
    expect(err.statusCode).toBe(403)
  })
})
