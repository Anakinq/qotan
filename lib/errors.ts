export class AppError extends Error {
  readonly statusCode: number
  readonly code: string
  readonly isOperational: boolean

  constructor(message: string, options?: { statusCode?: number; code?: string; cause?: unknown }) {
    super(message)
    this.name = 'AppError'
    this.statusCode = options?.statusCode ?? 500
    this.code = options?.code ?? 'INTERNAL_ERROR'
    this.isOperational = true

    if (options?.cause) {
      this.cause = options.cause
    }
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super(message, { statusCode: 400, code: 'VALIDATION_ERROR' })
    this.name = 'ValidationError'
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized') {
    super(message, { statusCode: 401, code: 'UNAUTHORIZED' })
    this.name = 'UnauthorizedError'
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden') {
    super(message, { statusCode: 403, code: 'FORBIDDEN' })
    this.name = 'ForbiddenError'
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Not found') {
    super(message, { statusCode: 404, code: 'NOT_FOUND' })
    this.name = 'NotFoundError'
  }
}

export function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message
  return 'An unexpected error occurred.'
}
