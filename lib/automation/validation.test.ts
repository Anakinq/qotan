import { describe, expect, it } from 'vitest'

import {
  validateCreateAutomation,
  validateUpdateAutomation,
  validateAutomationSuggestion,
  automationConditionSchema,
  automationScheduleSchema,
} from './validation'

describe('automationConditionSchema', () => {
  it('accepts valid condition', () => {
    const result = automationConditionSchema.safeParse({
      field: 'customer.segment',
      operator: 'equals',
      value: 'vip',
    })
    expect(result.success).toBe(true)
  })

  it('rejects invalid field', () => {
    const result = automationConditionSchema.safeParse({
      field: 'invalid.field',
      operator: 'equals',
      value: 'vip',
    })
    expect(result.success).toBe(false)
  })

  it('rejects invalid operator', () => {
    const result = automationConditionSchema.safeParse({
      field: 'customer.segment',
      operator: 'like',
      value: 'vip',
    })
    expect(result.success).toBe(false)
  })

  it('rejects unknown keys', () => {
    const result = automationConditionSchema.safeParse({
      field: 'customer.segment',
      operator: 'equals',
      value: 'vip',
      extra: 'not allowed',
    })
    expect(result.success).toBe(false)
  })
})

describe('automationScheduleSchema', () => {
  it('accepts valid schedule with interval_hours', () => {
    const result = automationScheduleSchema.safeParse({ interval_hours: 24 })
    expect(result.success).toBe(true)
  })

  it('accepts valid schedule with time_of_day', () => {
    const result = automationScheduleSchema.safeParse({ time_of_day: '09:00' })
    expect(result.success).toBe(true)
  })

  it('rejects invalid time_of_day format', () => {
    const result = automationScheduleSchema.safeParse({ time_of_day: '9am' })
    expect(result.success).toBe(false)
  })

  it('accepts undefined (optional)', () => {
    const result = automationScheduleSchema.safeParse(undefined)
    expect(result.success).toBe(true)
  })
})

describe('validateCreateAutomation', () => {
  it('returns ok for valid input', () => {
    const result = validateCreateAutomation({
      name: 'Test Rule',
      trigger_type: 'order.created',
      conditions: [],
      actions: [{ type: 'notify_staff', params: { title: 'Test', message: 'Hello' } }],
    })
    expect(result.ok).toBe(true)
  })

  it('returns error for missing name', () => {
    const result = validateCreateAutomation({
      trigger_type: 'order.created',
      actions: [{ type: 'notify_staff', params: { title: 'Test', message: 'Hello' } }],
    })
    expect(result.ok).toBe(false)
  })

  it('returns error for missing actions', () => {
    const result = validateCreateAutomation({
      name: 'Test Rule',
      trigger_type: 'order.created',
      actions: [],
    })
    expect(result.ok).toBe(false)
  })

  it('returns error for invalid trigger_type', () => {
    const result = validateCreateAutomation({
      name: 'Test Rule',
      trigger_type: 'invalid.trigger',
      actions: [{ type: 'notify_staff', params: { title: 'Test', message: 'Hello' } }],
    })
    expect(result.ok).toBe(false)
  })
})

describe('validateUpdateAutomation', () => {
  it('returns ok for valid partial update', () => {
    const result = validateUpdateAutomation({ name: 'Updated Name' })
    expect(result.ok).toBe(true)
  })

  it('returns error for empty update', () => {
    const result = validateUpdateAutomation({})
    expect(result.ok).toBe(false)
  })
})

describe('validateAutomationSuggestion', () => {
  it('returns ok for valid suggestion', () => {
    const result = validateAutomationSuggestion({
      name: 'Welcome customers',
      triggerType: 'customer.created',
      conditions: [],
      actions: [{ type: 'notify_staff', params: { title: 'New customer', message: 'Welcome!' } }],
      reason: 'Engage new customers immediately',
    })
    expect(result.ok).toBe(true)
  })

  it('returns error for invalid trigger type', () => {
    const result = validateAutomationSuggestion({
      name: 'Test',
      triggerType: 'invalid.trigger',
      actions: [{ type: 'notify_staff', params: { title: 'Test', message: 'Hello' } }],
    })
    expect(result.ok).toBe(false)
  })
})
