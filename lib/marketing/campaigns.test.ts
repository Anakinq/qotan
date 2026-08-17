import { describe, it, expect } from 'vitest'
import {
  assertCampaignTransition,
  CAMPAIGN_LIFECYCLE_TRANSITIONS,
} from './campaigns'
import { CampaignStateError } from './errors'
import type { CampaignStatus } from './types'

describe('campaign lifecycle', () => {
  describe('transition table', () => {
    it('has entries for all campaign statuses', () => {
      const allStatuses: CampaignStatus[] = [
        'draft', 'pending_approval', 'approved', 'publishing',
        'published', 'partially_published', 'failed', 'cancelled',
      ]
      for (const status of allStatuses) {
        expect(CAMPAIGN_LIFECYCLE_TRANSITIONS[status]).toBeDefined()
      }
    })

    it('terminal statuses have no transitions', () => {
      expect(CAMPAIGN_LIFECYCLE_TRANSITIONS.published).toEqual([])
      expect(CAMPAIGN_LIFECYCLE_TRANSITIONS.partially_published).toEqual([])
      expect(CAMPAIGN_LIFECYCLE_TRANSITIONS.failed).toEqual([])
      expect(CAMPAIGN_LIFECYCLE_TRANSITIONS.cancelled).toEqual([])
    })
  })

  describe('assertCampaignTransition', () => {
    it('allows valid transitions', () => {
      expect(() => assertCampaignTransition('draft', 'pending_approval')).not.toThrow()
      expect(() => assertCampaignTransition('draft', 'cancelled')).not.toThrow()
      expect(() => assertCampaignTransition('pending_approval', 'approved')).not.toThrow()
      expect(() => assertCampaignTransition('pending_approval', 'draft')).not.toThrow()
      expect(() => assertCampaignTransition('approved', 'publishing')).not.toThrow()
      expect(() => assertCampaignTransition('publishing', 'published')).not.toThrow()
      expect(() => assertCampaignTransition('publishing', 'partially_published')).not.toThrow()
      expect(() => assertCampaignTransition('publishing', 'failed')).not.toThrow()
    })

    it('rejects invalid transitions', () => {
      expect(() => assertCampaignTransition('draft', 'approved')).toThrow(CampaignStateError)
      expect(() => assertCampaignTransition('draft', 'publishing')).toThrow(CampaignStateError)
      expect(() => assertCampaignTransition('draft', 'published')).toThrow(CampaignStateError)
      expect(() => assertCampaignTransition('published', 'draft')).toThrow(CampaignStateError)
      expect(() => assertCampaignTransition('cancelled', 'draft')).toThrow(CampaignStateError)
      expect(() => assertCampaignTransition('failed', 'draft')).toThrow(CampaignStateError)
    })

    it('allows cancellation from any non-terminal state', () => {
      const nonTerminal: CampaignStatus[] = ['draft', 'pending_approval', 'approved', 'publishing']
      for (const status of nonTerminal) {
        expect(() => assertCampaignTransition(status, 'cancelled')).not.toThrow()
      }
    })

    it('rejects cancellation from terminal states', () => {
      expect(() => assertCampaignTransition('published', 'cancelled')).toThrow(CampaignStateError)
      expect(() => assertCampaignTransition('partially_published', 'cancelled')).toThrow(CampaignStateError)
      expect(() => assertCampaignTransition('failed', 'cancelled')).toThrow(CampaignStateError)
    })
  })
})
