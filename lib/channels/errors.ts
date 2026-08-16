/**
 * Channel-layer error types. These stay inside the channel layer — the AI
 * service and action engine never need to know about them.
 */

import { AppError } from '@/lib/errors'

export class ChannelVerificationError extends AppError {
  constructor(message = 'Webhook verification failed.') {
    super(message, { statusCode: 401, code: 'CHANNEL_VERIFICATION_FAILED' })
    this.name = 'ChannelVerificationError'
  }
}

export class ChannelInputError extends AppError {
  constructor(message = 'Invalid channel payload.') {
    super(message, { statusCode: 400, code: 'CHANNEL_INPUT_INVALID' })
    this.name = 'ChannelInputError'
  }
}

/** Raised when a channel is disabled or missing for a business. */
export class ChannelDisabledError extends AppError {
  constructor(message = 'This channel is disabled for the business.') {
    super(message, { statusCode: 403, code: 'CHANNEL_DISABLED' })
    this.name = 'ChannelDisabledError'
  }
}

/** Raised when a connection is missing or does not belong to the business. */
export class ChannelConnectionError extends AppError {
  constructor(message = 'Channel connection not found.', code = 'CHANNEL_CONNECTION_NOT_FOUND', statusCode = 404) {
    super(message, { statusCode, code })
    this.name = 'ChannelConnectionError'
  }
}

/** Raised when an external identity cannot be resolved or stored. */
export class ChannelIdentityError extends AppError {
  constructor(message = 'Channel identity resolution failed.') {
    super(message, { statusCode: 500, code: 'CHANNEL_IDENTITY_FAILED' })
    this.name = 'ChannelIdentityError'
  }
}

/** Raised when a channel secret cannot be stored or retrieved. */
export class ChannelSecretError extends AppError {
  constructor(message = 'Channel secret operation failed.') {
    super(message, { statusCode: 500, code: 'CHANNEL_SECRET_FAILED' })
    this.name = 'ChannelSecretError'
  }
}

/** Raised when provisioning or verifying a connection fails (4.4E). */
export class ChannelProvisioningError extends AppError {
  constructor(message = 'Channel provisioning failed.', code = 'CHANNEL_PROVISIONING_FAILED', statusCode = 422) {
    super(message, { statusCode, code })
    this.name = 'ChannelProvisioningError'
  }
}

/** Raised when a channel conversation is missing or does not belong to the business (4.4G). */
export class ChannelConversationError extends AppError {
  constructor(message = 'Channel conversation not found.', code = 'CHANNEL_CONVERSATION_NOT_FOUND', statusCode = 404) {
    super(message, { statusCode, code })
    this.name = 'ChannelConversationError'
  }
}
