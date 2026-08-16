import { AppError } from '@/lib/errors'

export class ConnectorInputError extends AppError {
  constructor(message: string) {
    super(message, { statusCode: 400, code: 'CONNECTOR_INPUT_INVALID' })
    this.name = 'ConnectorInputError'
  }
}

export class ConnectorConnectionError extends AppError {
  constructor(
    message = 'Connector connection not found.',
    code = 'CONNECTOR_CONNECTION_NOT_FOUND',
    statusCode = 404,
  ) {
    super(message, { statusCode, code })
    this.name = 'ConnectorConnectionError'
  }
}

export class ConnectorDisabledError extends AppError {
  constructor(message = 'Connector connection is disabled.') {
    super(message, { statusCode: 403, code: 'CONNECTOR_DISABLED' })
    this.name = 'ConnectorDisabledError'
  }
}

export class ConnectorNotSupportedError extends AppError {
  constructor(message = 'Connector type is not supported.') {
    super(message, { statusCode: 501, code: 'CONNECTOR_NOT_SUPPORTED' })
    this.name = 'ConnectorNotSupportedError'
  }
}

export class ConnectorSecretError extends AppError {
  constructor(message = 'Connector credentials could not be accessed.') {
    super(message, { statusCode: 500, code: 'CONNECTOR_SECRET_FAILED' })
    this.name = 'ConnectorSecretError'
  }
}

export class ConnectorSyncError extends AppError {
  constructor(message: string, options?: { code?: string }) {
    super(message, { statusCode: 422, code: options?.code ?? 'CONNECTOR_SYNC_FAILED' })
    this.name = 'ConnectorSyncError'
  }
}
