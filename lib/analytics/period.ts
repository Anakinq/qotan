/**
 * Period resolution utilities for analytics queries.
 *
 * All periods are resolved to ISO date strings (YYYY-MM-DD) using the
 * business timezone when available, falling back to UTC.
 */

import type { PeriodPreset, PeriodRange } from './types'

const MS_PER_DAY = 86_400_000

function toDateString(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function startOfDay(date: Date): Date {
  const d = new Date(date)
  d.setUTCHours(0, 0, 0, 0)
  return d
}

function endOfDay(date: Date): Date {
  const d = new Date(date)
  d.setUTCHours(23, 59, 59, 999)
  return d
}

export function resolvePeriod(
  preset: PeriodPreset | undefined,
  customFrom?: string,
  customTo?: string,
): PeriodRange {
  if (customFrom && customTo && !preset) {
    return { from: customFrom, to: customTo }
  }

  const now = new Date()
  const today = startOfDay(now)
  let from: Date

  switch (preset) {
    case 'today':
      from = new Date(today)
      break
    case '7d':
      from = new Date(today.getTime() - 6 * MS_PER_DAY)
      break
    case '90d':
      from = new Date(today.getTime() - 89 * MS_PER_DAY)
      break
    case '12m':
      from = new Date(today.getTime() - 364 * MS_PER_DAY)
      break
    case '30d':
    default:
      from = new Date(today.getTime() - 29 * MS_PER_DAY)
      break
  }

  return {
    from: toDateString(from),
    to: toDateString(endOfDay(now)),
  }
}

export function getPreviousPeriod(range: PeriodRange): PeriodRange {
  const fromMs = new Date(range.from).getTime()
  const toMs = new Date(range.to).getTime()
  const durationMs = toMs - fromMs

  return {
    from: toDateString(new Date(fromMs - durationMs)),
    to: toDateString(new Date(fromMs - MS_PER_DAY)),
  }
}

export function formatPeriodLabel(preset: PeriodPreset): string {
  switch (preset) {
    case 'today':
      return 'Today'
    case '7d':
      return 'Last 7 days'
    case '30d':
      return 'Last 30 days'
    case '90d':
      return 'Last 90 days'
    case '12m':
      return 'Last 12 months'
    default:
      return 'Last 30 days'
  }
}

export function generatePeriodIntervals(
  range: PeriodRange,
  maxBuckets: number = 30,
): { label: string; from: string; to: string }[] {
  const fromMs = new Date(range.from).getTime()
  const toMs = new Date(range.to).getTime()
  const durationMs = toMs - fromMs
  const bucketCount = Math.min(maxBuckets, Math.max(1, Math.ceil(durationMs / MS_PER_DAY) + 1))
  const bucketSizeMs = Math.ceil(durationMs / bucketCount)

  const buckets: { label: string; from: string; to: string }[] = []
  let cursor = fromMs

  for (let i = 0; i < bucketCount; i++) {
    const bucketFrom = new Date(cursor)
    const bucketTo = new Date(Math.min(cursor + bucketSizeMs, toMs))
    buckets.push({
      label: toDateString(bucketFrom),
      from: toDateString(bucketFrom),
      to: toDateString(bucketTo),
    })
    cursor = cursor + bucketSizeMs + MS_PER_DAY
  }

  return buckets
}
