import { describe, expect, it } from 'vitest'

import {
  assertAutomationTransition,
  computeNextRunAt,
} from './lifecycle'
import { AutomationStateError } from './errors'
import type { AutomationSchedule } from './types'

describe('assertAutomationTransition', () => {
  it('allows valid transitions', () => {
    expect(() => assertAutomationTransition('draft', 'pending_approval')).not.toThrow()
    expect(() => assertAutomationTransition('pending_approval', 'approved')).not.toThrow()
    expect(() => assertAutomationTransition('approved', 'active')).not.toThrow()
    expect(() => assertAutomationTransition('active', 'paused')).not.toThrow()
    expect(() => assertAutomationTransition('paused', 'active')).not.toThrow()
    expect(() => assertAutomationTransition('active', 'disabled')).not.toThrow()
    expect(() => assertAutomationTransition('disabled', 'active')).not.toThrow()
  })

  it('rejects invalid transitions', () => {
    expect(() => assertAutomationTransition('draft', 'active')).toThrow(AutomationStateError)
    expect(() => assertAutomationTransition('archived', 'active')).toThrow(AutomationStateError)
    expect(() => assertAutomationTransition('active', 'draft')).toThrow(AutomationStateError)
  })

  it('rejects self-transitions where not allowed', () => {
    // archived → archived should throw
    expect(() => assertAutomationTransition('archived', 'archived')).toThrow(AutomationStateError)
  })
})

describe('computeNextRunAt', () => {
  it('returns null for one-time schedules (no interval, no time_of_day)', () => {
    const schedule: AutomationSchedule = { timezone: 'UTC' }
    const firedAt = new Date('2025-01-15T10:00:00Z')
    expect(computeNextRunAt(schedule, firedAt)).toBeNull()
  })

  it('computes next run for interval_hours', () => {
    const schedule: AutomationSchedule = { interval_hours: 24 }
    const firedAt = new Date('2025-01-15T10:00:00Z')
    const next = computeNextRunAt(schedule, firedAt)
    expect(next).not.toBeNull()
    expect(next!.getTime()).toBe(firedAt.getTime() + 24 * 60 * 60 * 1000)
  })

  it('computes next run for time_of_day only', () => {
    const schedule: AutomationSchedule = { time_of_day: '09:00' }
    const firedAt = new Date('2025-01-15T10:00:00Z')
    const next = computeNextRunAt(schedule, firedAt)
    expect(next).not.toBeNull()
    expect(next!.getHours()).toBe(9)
    expect(next!.getMinutes()).toBe(0)
    // Should be the next day
    expect(next!.getDate()).toBe(16)
  })

  it('computes next run for time_of_day + day_of_week', () => {
    const schedule: AutomationSchedule = { time_of_day: '09:00', day_of_week: 'monday' }
    // Wednesday Jan 15, 2025
    const firedAt = new Date('2025-01-15T10:00:00Z')
    const next = computeNextRunAt(schedule, firedAt)
    expect(next).not.toBeNull()
    expect(next!.getDay()).toBe(1) // Monday
    expect(next!.getHours()).toBe(9)
  })

  it('returns null for invalid time_of_day', () => {
    const schedule: AutomationSchedule = { time_of_day: 'invalid' }
    const firedAt = new Date('2025-01-15T10:00:00Z')
    expect(computeNextRunAt(schedule, firedAt)).toBeNull()
  })

  it('returns null for invalid day_of_week', () => {
    const schedule: AutomationSchedule = { time_of_day: '09:00', day_of_week: 'funday' as any }
    const firedAt = new Date('2025-01-15T10:00:00Z')
    expect(computeNextRunAt(schedule, firedAt)).toBeNull()
  })
})
