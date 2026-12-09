/**
 * AI cost tracking (Phase 3.4).
 *
 * Records one row per AI provider call (tokens + estimated USD cost) and rolls
 * them up for the owner console. Cost is estimated in the app from a small
 * price table so the DB only stores what was computed at call time.
 *
 * /!\ PLACEHOLDER PRICING /!\ — the per-1K-token rates below are approximations
 * for cost ESTIMATION only and must be reviewed against the provider's current
 * price sheet (see DECISIONS.md). Unknown models fall back to DEFAULT_MODEL_PRICING.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { logger } from '@/lib/logger'

export interface ModelPricing {
  inputPer1kUsd: number
  outputPer1kUsd: number
}

export const MODEL_PRICING: Record<string, ModelPricing> = {
  // OpenAI models
  'gpt-4o-mini': { inputPer1kUsd: 0.00015, outputPer1kUsd: 0.0006 },
  'gpt-4o': { inputPer1kUsd: 0.0025, outputPer1kUsd: 0.01 },
  'gpt-4.1-mini': { inputPer1kUsd: 0.0004, outputPer1kUsd: 0.0016 },
  'gpt-4.1': { inputPer1kUsd: 0.002, outputPer1kUsd: 0.008 },
  // OpenRouter models (vendor-prefixed)
  'openai/gpt-4o-mini': { inputPer1kUsd: 0.00015, outputPer1kUsd: 0.0006 },
  'openai/gpt-4o': { inputPer1kUsd: 0.0025, outputPer1kUsd: 0.01 },
  'openai/gpt-4-turbo': { inputPer1kUsd: 0.01, outputPer1kUsd: 0.03 },
  'openai/gpt-4': { inputPer1kUsd: 0.03, outputPer1kUsd: 0.06 },
  'openai/gpt-3.5-turbo': { inputPer1kUsd: 0.0005, outputPer1kUsd: 0.0015 },
  // Anthropic models
  'anthropic/claude-3.5-sonnet': { inputPer1kUsd: 0.003, outputPer1kUsd: 0.015 },
  'anthropic/claude-3.5-haiku': { inputPer1kUsd: 0.00025, outputPer1kUsd: 0.00125 },
  'anthropic/claude-3-opus': { inputPer1kUsd: 0.015, outputPer1kUsd: 0.075 },
  'anthropic/claude-3-sonnet': { inputPer1kUsd: 0.003, outputPer1kUsd: 0.015 },
  'anthropic/claude-3-haiku': { inputPer1kUsd: 0.00025, outputPer1kUsd: 0.00125 },
  // Meta models
  'meta-llama/llama-3.3-70b-instruct': { inputPer1kUsd: 0.0009, outputPer1kUsd: 0.0009 },
  'meta-llama/llama-3.1-405b-instruct': { inputPer1kUsd: 0.003, outputPer1kUsd: 0.003 },
  'meta-llama/llama-3.1-70b-instruct': { inputPer1kUsd: 0.0009, outputPer1kUsd: 0.0009 },
  'meta-llama/llama-3.1-8b-instruct': { inputPer1kUsd: 0.00018, outputPer1kUsd: 0.00018 },
  // Google models
  'google/gemini-pro-1.5': { inputPer1kUsd: 0.0035, outputPer1kUsd: 0.0105 },
  'google/gemini-flash-1.5': { inputPer1kUsd: 0.000075, outputPer1kUsd: 0.0003 },
  // Mistral models
  'mistralai/mistral-large': { inputPer1kUsd: 0.008, outputPer1kUsd: 0.024 },
  'mistralai/mixtral-8x7b-instruct': { inputPer1kUsd: 0.0007, outputPer1kUsd: 0.0007 },
  // Cohere models
  'cohere/command-r-plus': { inputPer1kUsd: 0.003, outputPer1kUsd: 0.015 },
  'cohere/command-r': { inputPer1kUsd: 0.0005, outputPer1kUsd: 0.0015 },
}

export const DEFAULT_MODEL_PRICING: ModelPricing = { inputPer1kUsd: 0.0005, outputPer1kUsd: 0.0015 }

/** Longest-key substring match so `gpt-4o-mini` wins over `gpt-4o`. */
export function resolveModelPricing(model: string): ModelPricing {
  const key = (model || '').toLowerCase()
  if (MODEL_PRICING[key]) return MODEL_PRICING[key]
  const match = Object.keys(MODEL_PRICING)
    .sort((a, b) => b.length - a.length)
    .find((candidate) => key.includes(candidate))
  return match ? MODEL_PRICING[match] : DEFAULT_MODEL_PRICING
}

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

export function estimateCostUsd(
  usage: { promptTokens?: number | null; completionTokens?: number | null } | null | undefined,
  model: string,
): number {
  if (!usage) return 0
  const pricing = resolveModelPricing(model)
  const prompt = Number(usage.promptTokens ?? 0)
  const completion = Number(usage.completionTokens ?? 0)
  return round6((prompt / 1000) * pricing.inputPer1kUsd + (completion / 1000) * pricing.outputPer1kUsd)
}

export interface AiRequestLogEntry {
  businessId: string
  conversationId?: string | null
  provider: string
  model: string
  promptTokens?: number | null
  completionTokens?: number | null
  totalTokens?: number | null
  latencyMs?: number | null
  status?: 'success' | 'failed'
  metadata?: Record<string, unknown>
}

/** Best-effort insert; never throws into the caller's request path. */
export async function recordAiRequest(admin: SupabaseClient, entry: AiRequestLogEntry): Promise<void> {
  try {
    const promptTokens = Number(entry.promptTokens ?? 0)
    const completionTokens = Number(entry.completionTokens ?? 0)
    const totalTokens = Number(entry.totalTokens ?? promptTokens + completionTokens)
    const costUsd = estimateCostUsd({ promptTokens, completionTokens }, entry.model)

    const { error } = await admin.from('ai_request_logs').insert({
      business_id: entry.businessId,
      conversation_id: entry.conversationId ?? null,
      provider: entry.provider,
      model: entry.model,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: totalTokens,
      cost_usd: costUsd,
      latency_ms: Number(entry.latencyMs ?? 0),
      status: entry.status ?? 'success',
      metadata: entry.metadata ?? {},
    })

    if (error) {
      logger.warn('AI request log insert failed', { businessId: entry.businessId, error: error.message })
    }
  } catch (error) {
    logger.warn('AI request log threw', {
      businessId: entry.businessId,
      error: error instanceof Error ? error.message : 'unknown',
    })
  }
}

export interface AiUsageLogRow {
  business_id: string
  model: string
  prompt_tokens?: number | null
  completion_tokens?: number | null
  total_tokens?: number | null
  cost_usd?: number | null
  status?: string | null
}

export interface AiUsageSummary {
  requests: number
  failed: number
  promptTokens: number
  completionTokens: number
  totalTokens: number
  costUsd: number
  byBusiness: Array<{ businessId: string; requests: number; tokens: number; costUsd: number }>
  byModel: Array<{ model: string; requests: number; tokens: number; costUsd: number }>
}

export interface AiUsageQuerySummary extends AiUsageSummary {
  dataStatus: 'available' | 'empty' | 'unavailable' | 'truncated' | 'incomplete'
  recordCount: number | null
  unknownTokenRequests: number
}

/** Pure aggregation over `ai_request_logs` rows — DB-free for unit tests. */
export function buildUsageSummary(rows: AiUsageLogRow[]): AiUsageSummary {
  let requests = 0
  let failed = 0
  let promptTokens = 0
  let completionTokens = 0
  let totalTokens = 0
  let costUsd = 0
  const byBusiness = new Map<string, AiUsageSummary['byBusiness'][number]>()
  const byModel = new Map<string, AiUsageSummary['byModel'][number]>()

  for (const row of rows) {
    const prompt = Number(row.prompt_tokens ?? 0)
    const completion = Number(row.completion_tokens ?? 0)
    const total = Number(row.total_tokens ?? prompt + completion)
    const cost = Number(row.cost_usd ?? 0)

    requests += 1
    promptTokens += prompt
    completionTokens += completion
    totalTokens += total
    costUsd += cost
    if (row.status === 'failed') failed += 1

    const business = byBusiness.get(row.business_id) ?? { businessId: row.business_id, requests: 0, tokens: 0, costUsd: 0 }
    business.requests += 1
    business.tokens += total
    business.costUsd += cost
    byBusiness.set(row.business_id, business)

    const model = byModel.get(row.model) ?? { model: row.model, requests: 0, tokens: 0, costUsd: 0 }
    model.requests += 1
    model.tokens += total
    model.costUsd += cost
    byModel.set(row.model, model)
  }

  return {
    requests,
    failed,
    promptTokens,
    completionTokens,
    totalTokens,
    costUsd: round6(costUsd),
    byBusiness: [...byBusiness.values()]
      .map((b) => ({ ...b, costUsd: round6(b.costUsd) }))
      .sort((a, b) => b.costUsd - a.costUsd || b.requests - a.requests),
    byModel: [...byModel.values()]
      .map((m) => ({ ...m, costUsd: round6(m.costUsd) }))
      .sort((a, b) => b.costUsd - a.costUsd || b.requests - a.requests),
  }
}

export async function getAiUsageSummary(admin: SupabaseClient, input: { since: string }): Promise<AiUsageQuerySummary> {
  try {
    const { data, count, error } = await admin
      .from('ai_request_logs')
      .select('business_id,model,prompt_tokens,completion_tokens,total_tokens,cost_usd,status', { count: 'exact' })
      .gte('created_at', input.since)
      .limit(5000)

    if (error || !data) {
      return { ...buildUsageSummary([]), dataStatus: 'unavailable', recordCount: null, unknownTokenRequests: 0 }
    }

    const unknownTokenRequests = data.filter((row) => {
      const tokens = Number(row.total_tokens)
      return !Number.isSafeInteger(tokens) || tokens <= 0
    }).length
    const dataStatus = data.length === 0
      ? 'empty'
      : count != null && count > data.length
        ? 'truncated'
        : unknownTokenRequests > 0
          ? 'incomplete'
          : 'available'
    return {
      ...buildUsageSummary(data as AiUsageLogRow[]),
      dataStatus,
      recordCount: count ?? data.length,
      unknownTokenRequests,
    }
  } catch {
    return { ...buildUsageSummary([]), dataStatus: 'unavailable', recordCount: null, unknownTokenRequests: 0 }
  }
}
