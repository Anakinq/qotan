import { describe, it, expect } from 'vitest'
import {
  CAMPAIGN_STATUSES,
  CONTENT_STATUSES,
  PUBLICATION_STATUSES,
  MARKETING_CHANNELS,
  PUBLISHABLE_CHANNELS,
  CONTENT_TYPES,
  CONTENT_SOURCES,
  TARGET_SEGMENTS,
  MIN_SCHEDULE_AHEAD_MINUTES,
  MAX_SCHEDULE_AHEAD_DAYS,
  PUBLICATION_MAX_ATTEMPTS,
  PUBLICATION_CRON_INTERVAL_MINUTES,
} from './constants'
import type {
  CampaignStatus,
  ContentStatus,
  PublicationStatus,
  MarketingChannel,
  PublishableChannel,
  ContentType,
  ContentSource,
  TargetSegment,
} from './types'

describe('marketing constants', () => {
  it('campaign statuses match the CHECK constraint', () => {
    const expected: CampaignStatus[] = [
      'draft', 'pending_approval', 'approved', 'publishing',
      'published', 'partially_published', 'failed', 'cancelled',
    ]
    expect(CAMPAIGN_STATUSES).toEqual(expected)
  })

  it('content statuses match the CHECK constraint', () => {
    const expected: ContentStatus[] = [
      'draft', 'pending_approval', 'approved', 'scheduled',
      'publishing', 'published', 'partially_published', 'failed', 'cancelled',
    ]
    expect(CONTENT_STATUSES).toEqual(expected)
  })

  it('publication statuses match the CHECK constraint', () => {
    expect(PUBLICATION_STATUSES).toEqual(['queued', 'processing', 'sent', 'failed'])
  })

  it('publishable channels are a subset of marketing channels', () => {
    for (const ch of PUBLISHABLE_CHANNELS) {
      expect(MARKETING_CHANNELS).toContain(ch)
    }
    expect(PUBLISHABLE_CHANNELS).toEqual(['telegram', 'whatsapp'])
  })

  it('all marketing channels are valid', () => {
    expect(MARKETING_CHANNELS).toEqual(['telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'email'])
  })

  it('content types and sources are defined', () => {
    expect(CONTENT_TYPES).toEqual(['text', 'image_caption', 'email', 'link_post'])
    expect(CONTENT_SOURCES).toEqual(['ai_generated', 'manual', 'manual_edited'])
  })

  it('target segments are defined', () => {
    expect(TARGET_SEGMENTS).toEqual(['all', 'new', 'active', 'inactive', 'high_value', 'frequent', 'at_risk'])
  })

  it('scheduling constants are reasonable', () => {
    expect(MIN_SCHEDULE_AHEAD_MINUTES).toBeGreaterThanOrEqual(5)
    expect(MAX_SCHEDULE_AHEAD_DAYS).toBeGreaterThanOrEqual(30)
    expect(PUBLICATION_MAX_ATTEMPTS).toBeGreaterThanOrEqual(1)
    expect(PUBLICATION_CRON_INTERVAL_MINUTES).toBeGreaterThanOrEqual(1)
  })
})
