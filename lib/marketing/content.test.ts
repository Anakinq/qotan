import { describe, it, expect } from 'vitest'
import {
  assertContentTransition,
  CONTENT_LIFECYCLE_TRANSITIONS,
} from './content'
import { ContentStateError } from './errors'
import type { ContentStatus } from './types'

describe('content lifecycle', () => {
  describe('transition table', () => {
    it('has entries for all content statuses', () => {
      const allStatuses: ContentStatus[] = [
        'draft', 'pending_approval', 'approved', 'scheduled',
        'publishing', 'published', 'partially_published', 'failed', 'cancelled',
      ]
      for (const status of allStatuses) {
        expect(CONTENT_LIFECYCLE_TRANSITIONS[status]).toBeDefined()
      }
    })

    it('terminal statuses have no transitions', () => {
      expect(CONTENT_LIFECYCLE_TRANSITIONS.published).toEqual([])
      expect(CONTENT_LIFECYCLE_TRANSITIONS.partially_published).toEqual([])
      expect(CONTENT_LIFECYCLE_TRANSITIONS.failed).toEqual([])
      expect(CONTENT_LIFECYCLE_TRANSITIONS.cancelled).toEqual([])
    })
  })

  describe('assertContentTransition', () => {
    it('allows valid transitions', () => {
      expect(() => assertContentTransition('draft', 'pending_approval')).not.toThrow()
      expect(() => assertContentTransition('pending_approval', 'approved')).not.toThrow()
      expect(() => assertContentTransition('approved', 'scheduled')).not.toThrow()
      expect(() => assertContentTransition('approved', 'publishing')).not.toThrow()
      expect(() => assertContentTransition('scheduled', 'publishing')).not.toThrow()
      expect(() => assertContentTransition('publishing', 'published')).not.toThrow()
      expect(() => assertContentTransition('publishing', 'partially_published')).not.toThrow()
      expect(() => assertContentTransition('publishing', 'failed')).not.toThrow()
    })

    it('rejects invalid transitions', () => {
      expect(() => assertContentTransition('draft', 'approved')).toThrow(ContentStateError)
      expect(() => assertContentTransition('draft', 'publishing')).toThrow(ContentStateError)
      expect(() => assertContentTransition('draft', 'published')).toThrow(ContentStateError)
      expect(() => assertContentTransition('scheduled', 'published')).toThrow(ContentStateError)
      expect(() => assertContentTransition('published', 'draft')).toThrow(ContentStateError)
      expect(() => assertContentTransition('cancelled', 'draft')).toThrow(ContentStateError)
    })

    it('allows cancellation from draft, pending_approval, approved, and scheduled states', () => {
      const cancellable: ContentStatus[] = ['draft', 'pending_approval', 'approved', 'scheduled']
      for (const status of cancellable) {
        expect(() => assertContentTransition(status, 'cancelled')).not.toThrow()
      }
    })

    it('does not allow cancellation from publishing (only terminal outcomes allowed)', () => {
      expect(() => assertContentTransition('publishing', 'cancelled')).toThrow(ContentStateError)
    })

    it('allows rejection (pending_approval -> draft)', () => {
      expect(() => assertContentTransition('pending_approval', 'draft')).not.toThrow()
    })
  })
})
