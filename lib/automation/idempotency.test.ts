import { describe, expect, it } from 'vitest'

import {
  buildEventIdempotencyKey,
  buildScheduleIdempotencyKey,
  buildInventoryIdempotencyKey,
} from './idempotency'

describe('idempotency key generation', () => {
  describe('buildEventIdempotencyKey', () => {
    it('produces deterministic keys for same inputs', () => {
      const fixedDate = new Date('2025-01-15T10:00:00Z')
      const key1 = buildEventIdempotencyKey('b1', 'r1', 'order.created', 'e1', fixedDate)
      const key2 = buildEventIdempotencyKey('b1', 'r1', 'order.created', 'e1', fixedDate)
      expect(key1).toBe(key2)
    })

    it('produces different keys for different entities', () => {
      const fixedDate = new Date('2025-01-15T10:00:00Z')
      const key1 = buildEventIdempotencyKey('b1', 'r1', 'order.created', 'e1', fixedDate)
      const key2 = buildEventIdempotencyKey('b1', 'r1', 'order.created', 'e2', fixedDate)
      expect(key1).not.toBe(key2)
    })

    it('produces different keys for different trigger types', () => {
      const fixedDate = new Date('2025-01-15T10:00:00Z')
      const key1 = buildEventIdempotencyKey('b1', 'r1', 'order.created', 'e1', fixedDate)
      const key2 = buildEventIdempotencyKey('b1', 'r1', 'order.completed', 'e1', fixedDate)
      expect(key1).not.toBe(key2)
    })

    it('produces same key within 1-minute window', () => {
      const t1 = new Date('2025-01-15T10:00:00Z')
      const t2 = new Date('2025-01-15T10:00:30Z')
      const key1 = buildEventIdempotencyKey('b1', 'r1', 'order.created', 'e1', t1)
      const key2 = buildEventIdempotencyKey('b1', 'r1', 'order.created', 'e1', t2)
      expect(key1).toBe(key2)
    })

    it('produces different keys outside 1-minute window', () => {
      const t1 = new Date('2025-01-15T10:00:00Z')
      const t2 = new Date('2025-01-15T10:01:01Z')
      const key1 = buildEventIdempotencyKey('b1', 'r1', 'order.created', 'e1', t1)
      const key2 = buildEventIdempotencyKey('b1', 'r1', 'order.created', 'e1', t2)
      expect(key1).not.toBe(key2)
    })

    it('returns a 64-character hex string', () => {
      const key = buildEventIdempotencyKey('b1', 'r1', 'order.created', 'e1')
      expect(key).toMatch(/^[0-9a-f]{64}$/)
    })
  })

  describe('buildScheduleIdempotencyKey', () => {
    it('produces deterministic keys', () => {
      const fixedDate = new Date('2025-01-15T10:00:00Z')
      const key1 = buildScheduleIdempotencyKey('b1', 'r1', fixedDate)
      const key2 = buildScheduleIdempotencyKey('b1', 'r1', fixedDate)
      expect(key1).toBe(key2)
    })

    it('produces different keys for different rules', () => {
      const fixedDate = new Date('2025-01-15T10:00:00Z')
      const key1 = buildScheduleIdempotencyKey('b1', 'r1', fixedDate)
      const key2 = buildScheduleIdempotencyKey('b1', 'r2', fixedDate)
      expect(key1).not.toBe(key2)
    })
  })

  describe('buildInventoryIdempotencyKey', () => {
    it('produces deterministic keys', () => {
      const key1 = buildInventoryIdempotencyKey('b1', 'r1', 'p1')
      const key2 = buildInventoryIdempotencyKey('b1', 'r1', 'p1')
      expect(key1).toBe(key2)
    })

    it('produces different keys for different products', () => {
      const key1 = buildInventoryIdempotencyKey('b1', 'r1', 'p1')
      const key2 = buildInventoryIdempotencyKey('b1', 'r1', 'p2')
      expect(key1).not.toBe(key2)
    })
  })
})
