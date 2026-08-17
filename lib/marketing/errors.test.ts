import { describe, it, expect } from 'vitest'
import {
  CampaignNotFoundError,
  ContentNotFoundError,
  PublicationNotFoundError,
  CampaignStateError,
  ContentStateError,
  PublicationIdempotencyError,
  ChannelNotPublishableError,
  ChannelConnectionNotPublishableError,
  SchedulingError,
  MarketingAuthorizationError,
  MarketingAIGenerationError,
  PublicationClaimError,
  PublicationSendError,
} from './errors'

describe('marketing errors', () => {
  it('CampaignNotFoundError has correct status code and code', () => {
    const error = new CampaignNotFoundError('abc')
    expect(error.statusCode).toBe(404)
    expect(error.code).toBe('CAMPAIGN_NOT_FOUND')
    expect(error.message).toContain('abc')
  })

  it('ContentNotFoundError has correct status code', () => {
    const error = new ContentNotFoundError()
    expect(error.statusCode).toBe(404)
    expect(error.code).toBe('CONTENT_NOT_FOUND')
  })

  it('PublicationNotFoundError has correct status code', () => {
    const error = new PublicationNotFoundError()
    expect(error.statusCode).toBe(404)
    expect(error.code).toBe('PUBLICATION_NOT_FOUND')
  })

  it('CampaignStateError has 422 status', () => {
    const error = new CampaignStateError('bad transition')
    expect(error.statusCode).toBe(422)
    expect(error.code).toBe('CAMPAIGN_STATE_INVALID')
  })

  it('ContentStateError has 422 status', () => {
    const error = new ContentStateError('bad transition')
    expect(error.statusCode).toBe(422)
    expect(error.code).toBe('CONTENT_STATE_INVALID')
  })

  it('PublicationIdempotencyError has 409 status', () => {
    const error = new PublicationIdempotencyError()
    expect(error.statusCode).toBe(409)
    expect(error.code).toBe('PUBLICATION_IDEMPOTENCY_CONFLICT')
  })

  it('ChannelNotPublishableError includes channel name', () => {
    const error = new ChannelNotPublishableError('instagram')
    expect(error.statusCode).toBe(422)
    expect(error.code).toBe('CHANNEL_NOT_PUBLISHABLE')
    expect(error.message).toContain('instagram')
  })

  it('SchedulingError has 422 status', () => {
    const error = new SchedulingError('too soon')
    expect(error.statusCode).toBe(422)
    expect(error.code).toBe('SCHEDULING_INVALID')
  })

  it('MarketingAuthorizationError has 403 status', () => {
    const error = new MarketingAuthorizationError()
    expect(error.statusCode).toBe(403)
    expect(error.code).toBe('MARKETING_UNAUTHORIZED')
  })

  it('MarketingAIGenerationError has 502 status', () => {
    const error = new MarketingAIGenerationError()
    expect(error.statusCode).toBe(502)
    expect(error.code).toBe('MARKETING_AI_GENERATION_FAILED')
  })

  it('PublicationClaimError has 409 status', () => {
    const error = new PublicationClaimError()
    expect(error.statusCode).toBe(409)
    expect(error.code).toBe('PUBLICATION_CLAIM_FAILED')
  })

  it('PublicationSendError has 502 status', () => {
    const error = new PublicationSendError('send failed')
    expect(error.statusCode).toBe(502)
    expect(error.code).toBe('PUBLICATION_SEND_FAILED')
  })
})
