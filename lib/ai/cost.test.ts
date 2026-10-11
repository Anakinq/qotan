import { describe, expect, it, vi } from 'vitest'

import {
  buildUsageSummary,
  estimateCostUsd,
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
})