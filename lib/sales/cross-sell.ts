/**
 * Cross-selling (Phase 6) — co-occurrence driven, deterministic.
 *
 * "Customers who bought X also bought Y" is the ONLY source of truth here.
 * Products with no co-occurrence evidence produce nothing. Every suggestion
 * carries the co-occurrence count that justifies it.
 */

import type { CoOccurrence } from './relationships'
import { isSellable, type UpsellCandidate } from './upsell'

export interface CrossSellSuggestion {
  productId: string
  productName: string | null
  price: number | null
  currency: string
  cooccurrences: number
  reason: string
}

export interface CrossSellInput {
  target: { id: string; name: string }
  catalog: UpsellCandidate[]
  coOccurrences: CoOccurrence[]
  currency?: string
  limit?: number
}

export function buildCrossSellSuggestions(input: CrossSellInput): CrossSellSuggestion[] {
  const currency = input.currency ?? 'NGN'
  const limit = input.limit ?? 5

  const catalogById = new Map(input.catalog.map((candidate) => [candidate.id, candidate]))

  const suggestions: CrossSellSuggestion[] = []
  for (const occurrence of input.coOccurrences) {
    if (occurrence.productId === input.target.id) continue
    const candidate = catalogById.get(occurrence.productId)
    if (!candidate || !isSellable(candidate)) continue
    suggestions.push({
      productId: occurrence.productId,
      productName: occurrence.productName ?? candidate.name,
      price: candidate.price,
      currency,
      cooccurrences: occurrence.cooccurrences,
      reason: `Customers who bought ${input.target.name} also bought ${occurrence.productName ?? candidate.name} (${occurrence.cooccurrences} ${occurrence.cooccurrences === 1 ? 'time' : 'times'}).`,
    })
  }

  return suggestions.slice(0, limit)
}
