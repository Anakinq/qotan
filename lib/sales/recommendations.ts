/**
 * Sales recommendations (Phase 6) — the deterministic composition layer.
 *
 * Product-level and customer-level recommendations are built from explicit
 * evidence only:
 *   - cross-sell  -> co-occurrence over order history
 *   - upsell      -> variant upgrade or premium same-category alternative
 *   - alternative -> cheaper same-category option (for budget queries)
 *   - frequently_bought -> products a customer has bought repeatedly
 *
 * A recommendation MUST carry a human-readable reason. With no evidence the
 * result is empty — recommendations are never fabricated.
 */

import { buildCrossSellSuggestions } from './cross-sell'
import type { CoOccurrence } from './relationships'
import { buildUpsellOptions, isSellable, type UpsellCandidate, type UpsellOption } from './upsell'

export type RecommendationKind = 'cross_sell' | 'upsell' | 'alternative' | 'frequently_bought'

export interface Recommendation {
  productId: string
  productName: string
  price: number | null
  currency: string
  kind: RecommendationKind
  reason: string
  evidence: {
    cooccurrences?: number
    timesPurchased?: number
  }
}

export interface ProductRecommendationInput {
  target: UpsellCandidate
  variants: UpsellCandidate[]
  catalog: UpsellCandidate[]
  coOccurrences: CoOccurrence[]
  currency?: string
  limit?: number
}

/** Cheaper, sellable products in the same category (budget alternatives). */
export function findBudgetAlternatives(
  catalog: UpsellCandidate[],
  target: UpsellCandidate,
  currency: string,
  limit = 5,
): Recommendation[] {
  if (!target.categoryId) return []
  return catalog
    .filter(
      (candidate) =>
        candidate.id !== target.id &&
        candidate.categoryId === target.categoryId &&
        isSellable(candidate) &&
        (candidate.price ?? 0) < (target.price ?? 0),
    )
    .sort((a, b) => (b.price ?? 0) - (a.price ?? 0))
    .slice(0, limit)
    .map((candidate) => ({
      productId: candidate.id,
      productName: candidate.name,
      price: candidate.price,
      currency,
      kind: 'alternative' as const,
      reason: `A more affordable option in the same category at ${candidate.price ?? 0} ${currency}.`,
      evidence: {},
    }))
}

export function buildProductRecommendations(input: ProductRecommendationInput): Recommendation[] {
  const currency = input.currency ?? 'NGN'
  const limit = input.limit ?? 6

  const crossSell = buildCrossSellSuggestions({
    target: { id: input.target.id, name: input.target.name },
    catalog: input.catalog,
    coOccurrences: input.coOccurrences,
    currency,
    limit,
  }).map<Recommendation>((suggestion) => ({
    productId: suggestion.productId,
    productName: suggestion.productName ?? '',
    price: suggestion.price,
    currency,
    kind: 'cross_sell',
    reason: suggestion.reason,
    evidence: { cooccurrences: suggestion.cooccurrences },
  }))

  const upsell = buildUpsellOptions({
    target: input.target,
    variants: input.variants,
    catalog: input.catalog,
    currency,
    limit,
  }).map<Recommendation>(optionToRecommendation(currency))

  const alternatives = findBudgetAlternatives(input.catalog, input.target, currency, limit)

  // Prefer strongest evidence: cross-sell first, then upsells, then budget.
  return [...crossSell, ...upsell, ...alternatives].slice(0, limit)
}

export interface CustomerRecommendationInput {
  customerName: string
  metrics: {
    preferredProducts: { productId: string | null; productName: string; quantity: number }[]
  }
  catalog: UpsellCandidate[]
  /** Co-occurrence for the customer's most-purchased product. */
  coOccurrences: CoOccurrence[]
  currency?: string
  limit?: number
}

export function buildCustomerRecommendations(input: CustomerRecommendationInput): Recommendation[] {
  const currency = input.currency ?? 'NGN'
  const limit = input.limit ?? 6

  const recommendations: Recommendation[] = []

  // 1. Frequently bought — products this customer has ordered 2+ times.
  for (const preferred of input.metrics.preferredProducts) {
    if (preferred.quantity < 2) continue
    const productId = preferred.productId
    recommendations.push({
      productId: productId ?? `__name__:${preferred.productName}`,
      productName: preferred.productName,
      price: productId ? input.catalog.find((candidate) => candidate.id === productId)?.price ?? null : null,
      currency,
      kind: 'frequently_bought',
      reason: `${input.customerName} has bought ${preferred.productName} ${preferred.quantity} times.`,
      evidence: { timesPurchased: preferred.quantity },
    })
  }

  // 2. Cross-sell — co-occurring products the customer has NOT already bought.
  if (input.coOccurrences.length > 0) {
    const bought = new Set(
      input.metrics.preferredProducts
        .map((product) => product.productId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    )
    const catalogById = new Map(input.catalog.map((candidate) => [candidate.id, candidate]))
    for (const occurrence of input.coOccurrences) {
      if (bought.has(occurrence.productId)) continue
      const candidate = catalogById.get(occurrence.productId)
      if (!candidate || !isSellable(candidate)) continue
      recommendations.push({
        productId: occurrence.productId,
        productName: occurrence.productName ?? candidate.name,
        price: candidate.price,
        currency,
        kind: 'cross_sell',
        reason: `Customers who bought ${input.metrics.preferredProducts[0]?.productName ?? 'your usual items'} also bought ${occurrence.productName ?? candidate.name} (${occurrence.cooccurrences} ${occurrence.cooccurrences === 1 ? 'time' : 'times'}).`,
        evidence: { cooccurrences: occurrence.cooccurrences },
      })
    }
  }

  return recommendations.slice(0, limit)
}

function optionToRecommendation(currency: string): (option: UpsellOption) => Recommendation {
  return (option) => ({
    productId: option.productId,
    productName: option.productName,
    price: option.price,
    currency,
    kind: 'upsell',
    reason: option.reason,
    evidence: {},
  })
}
