/**
 * Phase 9 — Automation error types. Follows the same pattern as
 * lib/marketing/errors.ts — extends AppError with domain-specific codes.
 */

import { AppError } from '@/lib/errors'

export class AutomationNotFoundError extends AppError {
  constructor(id?: string) {
    super(id ? `Automation ${id} not found.` : 'Automation not found.', {
      statusCode: 404,
      code: 'AUTOMATION_NOT_FOUND',
    })
    this.name = 'AutomationNotFoundError'
  }
}

export class AutomationStateError extends AppError {
  constructor(message: string) {
    super(message, { statusCode: 422, code: 'AUTOMATION_STATE_INVALID' })
    this.name = 'AutomationStateError'
  }
}

export class AutomationApprovalError extends AppError {
  constructor(message: string) {
    super(message, { statusCode: 403, code: 'AUTOMATION_APPROVAL_INVALID' })
    this.name = 'AutomationApprovalError'
  }
}

export class AutomationValidationError extends AppError {
  constructor(message: string) {
    super(message, { statusCode: 400, code: 'AUTOMATION_VALIDATION_ERROR' })
    this.name = 'AutomationValidationError'
  }
}

export class AutomationActionError extends AppError {
  constructor(message: string, code = 'AUTOMATION_ACTION_FAILED') {
    super(message, { statusCode: 422, code })
    this.name = 'AutomationActionError'
  }
}

export class AutomationTriggerError extends AppError {
  constructor(message: string) {
    super(message, { statusCode: 422, code: 'AUTOMATION_TRIGGER_INVALID' })
    this.name = 'AutomationTriggerError'
  }
}

export class AutomationRunNotFoundError extends AppError {
  constructor(id?: string) {
    super(id ? `Automation run ${id} not found.` : 'Automation run not found.', {
      statusCode: 404,
      code: 'AUTOMATION_RUN_NOT_FOUND',
    })
    this.name = 'AutomationRunNotFoundError'
  }
}

export class AutomationClaimError extends AppError {
  constructor(message = 'Failed to claim automation run for processing.') {
    super(message, { statusCode: 409, code: 'AUTOMATION_CLAIM_FAILED' })
    this.name = 'AutomationClaimError'
  }
}

export class AutomationScheduleError extends AppError {
  constructor(message: string) {
    super(message, { statusCode: 422, code: 'AUTOMATION_SCHEDULE_INVALID' })
    this.name = 'AutomationScheduleError'
  }
}

export class AutomationContentError extends AppError {
  constructor(message: string) {
    super(message, { statusCode: 422, code: 'AUTOMATION_CONTENT_INVALID' })
    this.name = 'AutomationContentError'
  }
}

export class AutomationChannelError extends AppError {
  constructor(message: string) {
    super(message, { statusCode: 422, code: 'AUTOMATION_CHANNEL_INVALID' })
    this.name = 'AutomationChannelError'
  }
}
