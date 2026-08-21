import { describe, expect, it, vi, beforeEach } from 'vitest'

import { generateCorrelationId } from '@/lib/logger'

describe('correlation', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it('generateCorrelationId returns a UUID', () => {
    const id = generateCorrelationId()
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('resolveCorrelationId generates new ID when no request', async () => {
    const { resolveCorrelationId } = await import('@/lib/correlation')
    const id = resolveCorrelationId()
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('resolveCorrelationId preserves valid x-request-id header', async () => {
    const { resolveCorrelationId } = await import('@/lib/correlation')
    const testId = '12345678-1234-1234-1234-123456789abc'
    const request = new Request('http://localhost', {
      headers: { 'x-request-id': testId },
    })
    expect(resolveCorrelationId(request)).toBe(testId)
  })

  it('resolveCorrelationId generates new ID for invalid header', async () => {
    const { resolveCorrelationId } = await import('@/lib/correlation')
    const request = new Request('http://localhost', {
      headers: { 'x-request-id': 'not-a-uuid' },
    })
    const id = resolveCorrelationId(request)
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('withCorrelation wraps handler with correlation context', async () => {
    const { withCorrelation } = await import('@/lib/correlation')
    const { getCorrelationId } = await import('@/lib/logger')

    const handler = withCorrelation(async (_req: Request) => {
      const id = getCorrelationId()
      return { id } as any
    })

    const request = new Request('http://localhost')
    const result = await handler(request)
    expect(result.id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('withCorrelation preserves valid x-request-id', async () => {
    const { withCorrelation } = await import('@/lib/correlation')
    const { getCorrelationId } = await import('@/lib/logger')

    const testId = '12345678-1234-1234-1234-123456789abc'
    const handler = withCorrelation(async (_req: Request) => {
      return { id: getCorrelationId() } as any
    })

    const request = new Request('http://localhost', {
      headers: { 'x-request-id': testId },
    })
    const result = await handler(request)
    expect(result.id).toBe(testId)
  })
})
