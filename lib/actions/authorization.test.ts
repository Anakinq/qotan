import { describe, expect, it } from 'vitest'

import { assertActionAuthorized, isCustomerScopedAction } from '@/lib/actions/authorization'
import { ActionError } from '@/lib/actions/errors'

describe('assertActionAuthorized', () => {
  it('rejects every action without a verified customer identity', () => {
    for (const action of ['CREATE_ORDER', 'CANCEL_ORDER', 'UPDATE_ORDER'] as const) {
      expect(() => assertActionAuthorized(action, { businessId: 'b-1', customerId: null })).toThrow(ActionError)
    }
  })

  it('allows customer-scoped actions with a verified customer', () => {
    for (const action of ['CREATE_ORDER', 'CANCEL_ORDER', 'UPDATE_ORDER'] as const) {
      expect(() => assertActionAuthorized(action, { businessId: 'b-1', customerId: 'c-1' })).not.toThrow()
    }
  })

  it('flags all current actions as customer-scoped', () => {
    for (const action of ['CREATE_ORDER', 'CANCEL_ORDER', 'UPDATE_ORDER'] as const) {
      expect(isCustomerScopedAction(action)).toBe(true)
    }
  })

  it('throws CUSTOMER_NOT_VERIFIED', () => {
    try {
      assertActionAuthorized('CREATE_ORDER', { businessId: 'b-1', customerId: null })
      throw new Error('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(ActionError)
      expect((error as ActionError).code).toBe('CUSTOMER_NOT_VERIFIED')
    }
  })
})
