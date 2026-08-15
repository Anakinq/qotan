/**
 * Action-engine error codes and mapping from the Phase 2 RPC failure codes.
 *
 * The engine maps every RPC failure into a structured, safe ActionError. These
 * codes drive deterministic customer replies (never raw provider/RPC text) and
 * are recorded in action_requests + audit_logs.
 */

import type { RpcFailure } from '@/lib/business/rpc'

export type ActionErrorCode =
  | 'UNKNOWN_ACTION'
  | 'INVALID_PARAMETERS'
  | 'CUSTOMER_NOT_VERIFIED'
  | 'UNAUTHORIZED'
  | 'PRODUCT_NOT_FOUND'
  | 'PRODUCT_UNAVAILABLE'
  | 'INSUFFICIENT_STOCK'
  | 'ORDER_NOT_FOUND'
  | 'INVALID_ORDER_STATE'
  | 'CONFIRMATION_REQUIRED'
  | 'CONFIRMATION_EXPIRED'
  | 'CONFIRMATION_NOT_FOUND'
  | 'DUPLICATE_REQUEST'
  | 'IN_PROGRESS'
  | 'SUPERSEDED'
  | 'INTERNAL'

export class ActionError extends Error {
  readonly code: ActionErrorCode
  readonly details: Record<string, unknown>

  constructor(code: ActionErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message)
    this.name = 'ActionError'
    this.code = code
    this.details = details
  }
}

/** Map a Phase 2 SECURITY DEFINER RPC failure into a structured ActionError. */
export function actionErrorFromRpcFailure(failure: RpcFailure): ActionError {
  switch (failure.error) {
    case 'forbidden':
      return new ActionError('UNAUTHORIZED', 'This action is not permitted for this business.')
    case 'product_not_found':
      return new ActionError('PRODUCT_NOT_FOUND', 'A product in this order could not be found.')
    case 'customer_not_found':
      return new ActionError('CUSTOMER_NOT_VERIFIED', 'The customer identity could not be verified.')
    case 'order_not_found':
      return new ActionError('ORDER_NOT_FOUND', 'That order could not be found.')
    case 'insufficient_stock': {
      const product = typeof failure.product === 'string' ? failure.product : undefined
      const available = typeof failure.available === 'number' ? failure.available : undefined
      return new ActionError(
        'INSUFFICIENT_STOCK',
        product ? `${product} is out of stock right now.` : 'That item is out of stock right now.',
        { product, available },
      )
    }
    case 'product_unavailable':
      return new ActionError('PRODUCT_UNAVAILABLE', 'A product in this order is no longer available for ordering.')
    case 'invalid_transition':
    case 'invalid_status':
      return new ActionError('INVALID_ORDER_STATE', 'That order cannot change to the requested state.')
    case 'items_required':
    case 'invalid_item':
    case 'invalid_discount':
    case 'discount_exceeds_subtotal':
      return new ActionError('INVALID_PARAMETERS', 'The order parameters were not valid.')
    default:
      return new ActionError('INTERNAL', 'The action could not be completed. Please try again.')
  }
}
