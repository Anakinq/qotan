/**
 * Authorization rules for the action engine.
 *
 * Authorization happens HERE and in the executors — never in prompt text. The
 * model cannot grant privileges. A customer-scoped action requires a verified
 * customer identity (from the conversation, never from the model), and every
 * order/product reference is resolved server-side within the authenticated
 * business, so tenant and customer isolation are enforced by construction.
 */

import type { ActionName } from './types'
import { ActionError } from './errors'

export interface ActionAuthorizationContext {
  businessId: string
  customerId: string | null
}

export const CUSTOMER_SCOPED_ACTIONS: readonly ActionName[] = ['CREATE_ORDER', 'CANCEL_ORDER', 'UPDATE_ORDER']

/**
 * Throws ActionError when the action is not permitted for this context.
 * - CREATE_ORDER / CANCEL_ORDER / UPDATE_ORDER always require a verified
 *   customer identity; a customer can only ever act on their own data.
 */
export function assertActionAuthorized(action: ActionName, context: ActionAuthorizationContext): void {
  if (CUSTOMER_SCOPED_ACTIONS.includes(action)) {
    if (!context.customerId) {
      throw new ActionError(
        'CUSTOMER_NOT_VERIFIED',
        'A verified customer identity is required for this action. Please verify the customer first.',
      )
    }
  }
}

export function isCustomerScopedAction(action: ActionName): boolean {
  return CUSTOMER_SCOPED_ACTIONS.includes(action)
}
