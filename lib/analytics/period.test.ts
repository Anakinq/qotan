import { describe, expect, it } from 'vitest'

import { resolvePeriod, getPreviousPeriod, formatPeriodLabel, generatePeriodIntervals } from './period'

describe('period utilities', () => {
  describe('resolvePeriod', () => {
    it('resolves the 30d preset by default', () => {
      const result = resolvePeriod(undefined)
      expect(result.from).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(result.to).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      const fromMs = new Date(result.from).getTime()
      const toMs = new Date(result.to).getTime()
      const diffDays = Math.round((toMs - fromMs) / 86_400_000)
      expect(diffDays).toBeGreaterThanOrEqual(29)
      expect(diffDays).toBeLessThanOrEqual(30)
    })

    it('resolves the today preset', () => {
      const result = resolvePeriod('today')
      expect(result.from).toBe(result.to)
    })

    it('resolves the 7d preset', () => {
      const result = resolvePeriod('7d')
      const fromMs = new Date(result.from).getTime()
      const toMs = new Date(result.to).getTime()
      const diffDays = Math.round((toMs - fromMs) / 86_400_000)
      expect(diffDays).toBeGreaterThanOrEqual(6)
      expect(diffDays).toBeLessThanOrEqual(7)
    })

    it('resolves the 90d preset', () => {
      const result = resolvePeriod('90d')
      const fromMs = new Date(result.from).getTime()
      const toMs = new Date(result.to).getTime()
      const diffDays = Math.round((toMs - fromMs) / 86_400_000)
      expect(diffDays).toBeGreaterThanOrEqual(89)
      expect(diffDays).toBeLessThanOrEqual(90)
    })

    it('resolves the 12m preset', () => {
      const result = resolvePeriod('12m')
      const fromMs = new Date(result.from).getTime()
      const toMs = new Date(result.to).getTime()
      const diffDays = Math.round((toMs - fromMs) / 86_400_000)
      expect(diffDays).toBeGreaterThanOrEqual(364)
      expect(diffDays).toBeLessThanOrEqual(365)
    })

    it('uses custom from/to dates when provided', () => {
      const result = resolvePeriod(undefined, '2026-01-01', '2026-01-31')
      expect(result.from).toBe('2026-01-01')
      expect(result.to).toBe('2026-01-31')
    })

    it('uses the preset when both preset and custom dates are provided', () => {
      const result = resolvePeriod('30d', '2026-06-01', '2026-06-15')
      const fromMs = new Date(result.from).getTime()
      const toMs = new Date(result.to).getTime()
      const diffDays = Math.round((toMs - fromMs) / 86_400_000)
      expect(diffDays).toBeGreaterThanOrEqual(29)
      expect(diffDays).toBeLessThanOrEqual(30)
    })
  })

  describe('getPreviousPeriod', () => {
    it('computes the previous period with the same duration', () => {
      const range = { from: '2026-07-01', to: '2026-07-31' }
      const prev = getPreviousPeriod(range)
      expect(prev.from).toBe('2026-06-01')
      expect(prev.to).toBe('2026-06-30')
    })

    it('handles a single-day range', () => {
      const range = { from: '2026-07-15', to: '2026-07-15' }
      const prev = getPreviousPeriod(range)
      expect(prev.to).toBe('2026-07-14')
    })

    it('handles a 7-day range', () => {
      const range = { from: '2026-07-08', to: '2026-07-14' }
      const prev = getPreviousPeriod(range)
      expect(prev.from).toBe('2026-07-02')
      expect(prev.to).toBe('2026-07-07')
    })
  })

  describe('formatPeriodLabel', () => {
    it('formats today', () => {
      expect(formatPeriodLabel('today')).toBe('Today')
    })

    it('formats 7d', () => {
      expect(formatPeriodLabel('7d')).toBe('Last 7 days')
    })

    it('formats 30d', () => {
      expect(formatPeriodLabel('30d')).toBe('Last 30 days')
    })

    it('formats 90d', () => {
      expect(formatPeriodLabel('90d')).toBe('Last 90 days')
    })

    it('formats 12m', () => {
      expect(formatPeriodLabel('12m')).toBe('Last 12 months')
    })

    it('defaults to 30d label for unknown presets', () => {
      expect(formatPeriodLabel('unknown' as never)).toBe('Last 30 days')
    })
  })

  describe('generatePeriodIntervals', () => {
    it('generates at least one interval', () => {
      const range = { from: '2026-07-01', to: '2026-07-01' }
      const intervals = generatePeriodIntervals(range)
      expect(intervals.length).toBeGreaterThanOrEqual(1)
    })

    it('generates daily intervals for a 5-day range', () => {
      const range = { from: '2026-07-01', to: '2026-07-05' }
      const intervals = generatePeriodIntervals(range, 30)
      expect(intervals.length).toBe(5)
      expect(intervals[0].from).toBe('2026-07-01')
      expect(intervals[intervals.length - 1].to).toBe('2026-07-05')
    })

    it('respects maxBuckets', () => {
      const range = { from: '2026-01-01', to: '2026-03-31' }
      const intervals = generatePeriodIntervals(range, 5)
      expect(intervals.length).toBeLessThanOrEqual(5)
    })

    it('all intervals have valid labels', () => {
      const range = { from: '2026-06-01', to: '2026-06-10' }
      const intervals = generatePeriodIntervals(range)
      for (const interval of intervals) {
        expect(interval.label).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        expect(interval.from).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        expect(interval.to).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      }
    })
  })
})
