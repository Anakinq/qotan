import { describe, expect, it, vi } from 'vitest'

import {
  buildUsageSummary,
  estimateCostUsd,
  getAiUsageSummary,
  recordAiRequest,
  resolveModelPricing,
  DEFAULT_MODEL_PRICING,
  MODEL_PRICING,
} from './cost'

describe('resolveModelPricing', () => {
  it('matches exact keys', () => {
    expect(resolveModelPricing('gpt-4o-mini')).toBe(MODEL_PRICING['gpt-4o-mini'])
    expect(resolveModelPricing('gpt-4o')).toBe(MODEL_PRICING['gpt-4o'])
  })

  it('matches longest prefix first', () => {
    expect(resolveModelPricing('gpt-4o-mini-2024-07-18')).toBe(MODEL_PRICING['gpt-4o-mini'])
    expect(resolveModelPricing('gpt-4o-2024-08-06')).toBe(MODEL_PRICING['gpt-4o'])
  })

  it('falls back to default for unknown models', () => {
    expect(resolveModelPricing('unknown-model')).toBe(DEFAULT_MODEL_PRICING)
    expect(resolveModelPricing('')).toBe(DEFAULT_MODEL_PRICING)
  })
})

describe('estimateCostUsd', () => {
  it('computes cost from prompt + completion tokens', () => {
    const pricing = MODEL_PRICING['gpt-4o-mini']
    const expected = (500 / 1000) * pricing.inputPer1kUsd + (200 / 1000) * pricing.outputPer1kUsd
    expect(estimateCostUsd({ promptTokens: 500, completionTokens: 200 }, 'gpt-4o-mini')).toBeCloseTo(expected, 8)
  })

  it('handles missing usage gracefully', () => {
    expect(estimateCostUsd(null, 'gpt-4o')).toBe(0)
    expect(estimateCostUsd(undefined, 'gpt-4o')).toBe(0)
    expect(estimateCostUsd({ promptTokens: null, completionTokens: null }, 'gpt-4o')).toBe(0)
  })

  it('uses default pricing for unknown models', () => {
    const expected = (100 / 1000) * DEFAULT_MODEL_PRICING.inputPer1kUsd + (50 / 1000) * DEFAULT_MODEL_PRICING.outputPer1kUsd
    expect(estimateCostUsd({ promptTokens: 100, completionTokens: 50 }, 'completely-unknown')).toBeCloseTo(expected, 8)
  })
})

describe('recordAiRequest', () => {
  it('inserts a row with computed cost', async () => {
    const insertMock = vi.fn(() => ({ error: null }))
    const admin = {
      from: vi.fn(() => ({
        insert: insertMock,
      })),
    } as never

    await recordAiRequest(admin, {
      businessId: 'b-1',
      conversationId: 'conv-1',
      provider: 'openai',
      model: 'gpt-4o-mini',
      promptTokens: 1000,
      completionTokens: 500,
      latencyMs: 1234,
    })

    expect(admin.from).toHaveBeenCalledWith('ai_request_logs')
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        business_id: 'b-1',
        conversation_id: 'conv-1',
        provider: 'openai',
        model: 'gpt-4o-mini',
        prompt_tokens: 1000,
        completion_tokens: 500,
        total_tokens: 1500,
        latency_ms: 1234,
        status: 'success',
      }),
    )
  })

  it('does not throw on insert error', async () => {
    const admin = {
      from: vi.fn(() => ({
        insert: vi.fn(() => ({ error: { message: 'db error' } })),
      })),
    } as never

    await expect(recordAiRequest(admin, { businessId: 'b-1', provider: 'p', model: 'm', promptTokens: 1, completionTokens: 1 })).resolves.toBeUndefined()
  })
})

describe('buildUsageSummary', () => {
  it('aggregates correctly for multiple rows', () => {
    const rows = [
      { business_id: 'b-1', model: 'gpt-4o-mini', prompt_tokens: 100, completion_tokens: 50, total_tokens: 150, cost_usd: 0.001, status: 'success' },
      { business_id: 'b-1', model: 'gpt-4o-mini', prompt_tokens: 200, completion_tokens: 100, total_tokens: 300, cost_usd: 0.002, status: 'success' },
      { business_id: 'b-2', model: 'gpt-4o', prompt_tokens: 500, completion_tokens: 250, total_tokens: 750, cost_usd: 0.01, status: 'success' },
      { business_id: 'b-1', model: 'gpt-4o-mini', prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost_usd: 0.0001, status: 'failed' },
    ]

    const summary = buildUsageSummary(rows as never)

    expect(summary.requests).toBe(4)
    expect(summary.failed).toBe(1)
    expect(summary.promptTokens).toBe(810)
    expect(summary.completionTokens).toBe(405)
    expect(summary.totalTokens).toBe(1215)
    expect(summary.costUsd).toBeCloseTo(0.0131, 6)
    expect(summary.byBusiness).toEqual([
      { businessId: 'b-2', requests: 1, tokens: 750, costUsd: 0.01 },
      { businessId: 'b-1', requests: 3, tokens: 465, costUsd: 0.0031 },
    ])
    expect(summary.byModel).toEqual([
      { model: 'gpt-4o', requests: 1, tokens: 750, costUsd: 0.01 },
      { model: 'gpt-4o-mini', requests: 3, tokens: 465, costUsd: 0.0031 },
    ])
  })

  it('handles empty array', () => {
    expect(buildUsageSummary([])).toEqual({
      requests: 0,
      failed: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      byBusiness: [],
      byModel: [],
    })
  })

  describe('getAiUsageSummary', () => {
    function adminWithUsageResult(result: { data: unknown[] | null; count: number | null; error: { message: string } | null }) {
      const limit = vi.fn().mockResolvedValue(result)
      const admin = {
        from: vi.fn(() => ({
          select: vi.fn(() => ({
            gte: vi.fn(() => ({ limit })),
          })),
        })),
      } as never
      return { admin, limit }
    }

    it('distinguishes an empty period from a zero-cost period', async () => {
      const { admin } = adminWithUsageResult({ data: [], count: 0, error: null })
      const summary = await getAiUsageSummary(admin, { since: '2026-12-01T00:00:00.000Z' })

      expect(summary.dataStatus).toBe('empty')
      expect(summary.recordCount).toBe(0)
    })

    it('reports database errors as unavailable instead of zero usage', async () => {
      const { admin } = adminWithUsageResult({ data: null, count: null, error: { message: 'unavailable' } })
      const summary = await getAiUsageSummary(admin, { since: '2026-12-01T00:00:00.000Z' })

      expect(summary.dataStatus).toBe('unavailable')
      expect(summary.recordCount).toBeNull()
    })

    it('marks a capped response as partial when exact row count exceeds loaded rows', async () => {
      const { admin } = adminWithUsageResult({
        data: [{ business_id: 'b-1', model: 'gpt-4o-mini', total_tokens: 10 }],
        count: 5001,
        error: null,
      })
      const summary = await getAiUsageSummary(admin, { since: '2026-12-01T00:00:00.000Z' })

      expect(summary.dataStatus).toBe('truncated')
      expect(summary.recordCount).toBe(5001)
    })

    it('marks requests without provider token counts as incomplete rather than zero usage', async () => {
      const { admin } = adminWithUsageResult({
        data: [{ business_id: 'b-1', model: 'gpt-4o-mini', total_tokens: 0 }],
        count: 1,
        error: null,
      })
      const summary = await getAiUsageSummary(admin, { since: '2026-12-01T00:00:00.000Z' })

      expect(summary.dataStatus).toBe('incomplete')
      expect(summary.unknownTokenRequests).toBe(1)
    })
  })
})