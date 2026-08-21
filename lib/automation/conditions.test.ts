import { describe, expect, it } from 'vitest'

import { evaluateConditions } from './conditions'
import type { AutomationCondition } from './types'

describe('evaluateConditions', () => {
  const context = {
    customer: { segment: 'vip', order_count: 15, total_spend: 2500 },
    order: { total: 150, status: 'completed', item_count: 3, channel: 'whatsapp' },
    payment: { status: 'paid', amount: 150 },
    inventory: { quantity: 2, threshold: 5, product_name: 'Widget' },
  }

  it('returns true for empty conditions', () => {
    expect(evaluateConditions([], context)).toBe(true)
  })

  it('equals operator matches', () => {
    const conditions: AutomationCondition[] = [
      { field: 'customer.segment', operator: 'equals', value: 'vip' },
    ]
    expect(evaluateConditions(conditions, context)).toBe(true)
  })

  it('equals operator does not match', () => {
    const conditions: AutomationCondition[] = [
      { field: 'customer.segment', operator: 'equals', value: 'regular' },
    ]
    expect(evaluateConditions(conditions, context)).toBe(false)
  })

  it('not_equals operator', () => {
    const conditions: AutomationCondition[] = [
      { field: 'customer.segment', operator: 'not_equals', value: 'regular' },
    ]
    expect(evaluateConditions(conditions, context)).toBe(true)
  })

  it('greater_than operator', () => {
    const conditions: AutomationCondition[] = [
      { field: 'order.total', operator: 'greater_than', value: 100 },
    ]
    expect(evaluateConditions(conditions, context)).toBe(true)
  })

  it('less_than operator', () => {
    const conditions: AutomationCondition[] = [
      { field: 'order.total', operator: 'less_than', value: 100 },
    ]
    expect(evaluateConditions(conditions, context)).toBe(false)
  })

  it('contains operator on string', () => {
    const conditions: AutomationCondition[] = [
      { field: 'order.channel', operator: 'contains', value: 'what' },
    ]
    expect(evaluateConditions(conditions, context)).toBe(true)
  })

  it('contains operator on array', () => {
    const ctx = { tags: ['a', 'b', 'c'] }
    const conditions: AutomationCondition[] = [
      { field: 'tags', operator: 'contains', value: 'b' },
    ]
    expect(evaluateConditions(conditions, ctx)).toBe(true)
  })

  it('in operator matches', () => {
    const conditions: AutomationCondition[] = [
      { field: 'order.status', operator: 'in', value: ['completed', 'shipped'] },
    ]
    expect(evaluateConditions(conditions, context)).toBe(true)
  })

  it('in operator does not match', () => {
    const conditions: AutomationCondition[] = [
      { field: 'order.status', operator: 'in', value: ['pending', 'cancelled'] },
    ]
    expect(evaluateConditions(conditions, context)).toBe(false)
  })

  it('AND semantics: all conditions must pass', () => {
    const conditions: AutomationCondition[] = [
      { field: 'customer.segment', operator: 'equals', value: 'vip' },
      { field: 'order.total', operator: 'greater_than', value: 100 },
      { field: 'inventory.quantity', operator: 'less_than', value: 5 },
    ]
    expect(evaluateConditions(conditions, context)).toBe(true)
  })

  it('AND semantics: one condition fails', () => {
    const conditions: AutomationCondition[] = [
      { field: 'customer.segment', operator: 'equals', value: 'vip' },
      { field: 'order.total', operator: 'greater_than', value: 500 },
    ]
    expect(evaluateConditions(conditions, context)).toBe(false)
  })

  it('resolves nested field paths', () => {
    const conditions: AutomationCondition[] = [
      { field: 'inventory.product_name', operator: 'equals', value: 'Widget' },
    ]
    expect(evaluateConditions(conditions, context)).toBe(true)
  })

  it('returns false for non-existent field', () => {
    const conditions: AutomationCondition[] = [
      { field: 'nonexistent.field', operator: 'equals', value: 'anything' },
    ]
    expect(evaluateConditions(conditions, context)).toBe(false)
  })

  it('handles null/undefined in context', () => {
    const ctx = { customer: null }
    const conditions: AutomationCondition[] = [
      { field: 'customer.segment', operator: 'equals', value: 'vip' },
    ]
    expect(evaluateConditions(conditions, ctx)).toBe(false)
  })
})
