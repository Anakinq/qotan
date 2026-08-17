/**
 * Marketing-layer error types. Follows the same pattern as
 * lib/channels/errors.ts — extends AppError with domain-specific codes.
 */

import { AppError } from '@/lib/errors'

export class CampaignNotFoundError extends AppError {
  constructor(id?: string) {
    super(id ? `Campaign ${id} not found.` : 'Campaign not found.', {
      statusCode: 404,
      code: 'CAMPAIGN_NOT_FOUND',
    })
    this.name = 'CampaignNotFoundError'
  }
}

export class ContentNotFoundError extends AppError {
  constructor(id?: string) {
    super(id ? `Content ${id} not found.` : 'Content not found.', {
      statusCode: 404,
      code: 'CONTENT_NOT_FOUND',
    })
    this.name = 'ContentNotFoundError'
  }
}

export class PublicationNotFoundError extends AppError {
  constructor(id?: string) {
    super(id ? `Publication ${id} not found.` : 'Publication not found.', {
      statusCode: 404,
      code: 'PUBLICATION_NOT_FOUND',
    })
    this.name = 'PublicationNotFoundError'
  }
}

export class CampaignStateError extends AppError {
  constructor(message: string) {
    super(message, { statusCode: 422, code: 'CAMPAIGN_STATE_INVALID' })
    this.name = 'CampaignStateError'
  }
}

export class ContentStateError extends AppError {
  constructor(message: string) {
    super(message, { statusCode: 422, code: 'CONTENT_STATE_INVALID' })
    this.name = 'ContentStateError'
  }
}

export class PublicationIdempotencyError extends AppError {
  constructor() {
    super('A publication for this content and channel already exists.', {
      statusCode: 409,
      code: 'PUBLICATION_IDEMPOTENCY_CONFLICT',
    })
    this.name = 'PublicationIdempotencyError'
  }
}

export class ChannelNotPublishableError extends AppError {
  constructor(channel: string) {
    super(`Channel "${channel}" does not support marketing publication.`, {
      statusCode: 422,
      code: 'CHANNEL_NOT_PUBLISHABLE',
    })
    this.name = 'ChannelNotPublishableError'
  }
}

export class ChannelConnectionNotPublishableError extends AppError {
  constructor() {
    super('The selected channel connection does not support outbound marketing.', {
      statusCode: 422,
      code: 'CHANNEL_CONNECTION_NOT_PUBLISHABLE',
    })
    this.name = 'ChannelConnectionNotPublishableError'
  }
}

export class SchedulingError extends AppError {
  constructor(message: string) {
    super(message, { statusCode: 422, code: 'SCHEDULING_INVALID' })
    this.name = 'SchedulingError'
  }
}

export class MarketingAuthorizationError extends AppError {
  constructor(message = 'You do not have permission to perform this marketing action.') {
    super(message, { statusCode: 403, code: 'MARKETING_UNAUTHORIZED' })
    this.name = 'MarketingAuthorizationError'
  }
}

export class MarketingAIGenerationError extends AppError {
  constructor(message = 'AI content generation failed.') {
    super(message, { statusCode: 502, code: 'MARKETING_AI_GENERATION_FAILED' })
    this.name = 'MarketingAIGenerationError'
  }
}

export class PublicationClaimError extends AppError {
  constructor(message = 'Failed to claim publication for processing.') {
    super(message, { statusCode: 409, code: 'PUBLICATION_CLAIM_FAILED' })
    this.name = 'PublicationClaimError'
  }
}

export class PublicationSendError extends AppError {
  constructor(message: string, providerError?: string) {
    super(message, { statusCode: 502, code: 'PUBLICATION_SEND_FAILED' })
    this.name = 'PublicationSendError'
    if (providerError) {
      this.cause = providerError
    }
  }
}
