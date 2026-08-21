/**
 * Correlation middleware — wraps a request handler with a correlation ID so that
 * every log emitted during the request carries the same ID.
 *
 * Usage in route handlers:
 *
 *   import { withCorrelation } from '@/lib/correlation'
 *   export const POST = withCorrelation(async (request) => { ... })
 *
 * The middleware also preserves an incoming `x-request-id` header when present
 * (useful when an upstream gateway already assigns one).
 */

import { correlationStore, generateCorrelationId, type LogContext } from '@/lib/logger'

const REQUEST_ID_HEADER = 'x-request-id'

export interface CorrelationContext {
  correlationId: string
}

/**
 * Wrap an async route handler with correlation context.  Generates a new
 * correlation ID or honours an incoming `x-request-id` header.
 *
 * The generic accepts any async function that takes a Request as its first
 * parameter; remaining parameters are passed through.
 */
export function withCorrelation<T extends (...args: any[]) => Promise<any>>(
  handler: T,
): T {
  const wrapped = async (request: Request, ...rest: unknown[]) => {
    const incoming = request.headers.get(REQUEST_ID_HEADER)
    const correlationId = (incoming && /^[0-9a-f-]{36}$/i.test(incoming))
      ? incoming
      : generateCorrelationId()

    return correlationStore.run({ correlationId }, () => handler(request, ...rest))
  }

  return wrapped as T
}

/**
 * Extract the correlation ID from a request header, or generate a fresh one.
 * Intended for fire-and-forget paths where withCorrelation cannot be used.
 */
export function resolveCorrelationId(request?: Request | null): string {
  const incoming = request?.headers.get(REQUEST_ID_HEADER)
  if (incoming && /^[0-9a-f-]{36}$/i.test(incoming)) return incoming
  return generateCorrelationId()
}

/**
 * Return a LogContext pre-populated with the current correlation ID.
 * Useful for passing into logger calls in non-middleware contexts.
 */
export function correlationContext(): LogContext {
  const id = correlationStore.getStore()?.correlationId
  return id ? { correlationId: id } : {}
}
