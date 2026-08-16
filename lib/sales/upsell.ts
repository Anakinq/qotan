/**
 * Upselling (Phase 6) — deterministic, evidence-based upgrade paths.
 *
 * Two shapes of upsell:
 *   1. Variant upgrade — a higher-priced variant of the SAME product
 *      (e.g. larger capacity). Uses effective prices (variant fallback).
 *   2. Premium alternative — a higher-priced product in the same category.
 *
 * Nothing is ever recommended without an explicit, verifiable reason. When
 * there is no evidence for an upgrade, the result is empty — never guessed.
 */

export interface UpsellOption {
  productId: string
  productName: string
  price: number
  currency: string
  reason: string
  kind: 'variant_upgrade' | 'premium_alternative'
  variantId?: string
}

export interface UpsellCandidate {
  id: string
  name: string
  sku?: string | null
  price: number | null
  currency?: string
  categoryId?: string | null
  status?: string
  availability?: string
  options?: Record<string, string>
}

export interface UpsellInput {
  target: UpsellCandidate
  variants: UpsellCandidate[]
  catalog: UpsellCandidate[]
  currency?: string
  limit?: number
}

export function isSellable(candidate: UpsellCandidate): boolean {
  const status = candidate.status ?? 'active'
  const availability = candidate.availability ?? 'available'
  return status === 'active' && availability === 'available'
}

/** Higher-priced variants of the same product, cheapest upgrade first. */
export function findVariantUpgrades(
  variants: UpsellCandidate[],
  target: UpsellCandidate,
  currency: string,
): UpsellOption[] {
  const parentPrice = target.price ?? 0
  return variants
    .filter((variant) => isSellable(variant))
    .map((variant) => ({ variant, effectivePrice: variant.price ?? parentPrice }))
    .filter(({ effectivePrice }) => effectivePrice > parentPrice)
    .sort((a, b) => a.effectivePrice - b.effectivePrice)
    .map(({ variant, effectivePrice }) => ({
      productId: target.id,
      productName: target.name,
      price: effectivePrice,
      currency,
      kind: 'variant_upgrade' as const,
      variantId: variant.id,
      reason: `Upgrade to the ${variant.name ? `"${variant.name}" ` : ''}option at ${effectivePrice} ${currency}.`,
    }))
}

/** Higher-priced, sellable products in the same category, closest price first. */
export function findPremiumAlternatives(
  catalog: UpsellCandidate[],
  target: UpsellCandidate,
  currency: string,
  limit = 5,
): UpsellOption[] {
  if (!target.categoryId) return []
  return catalog
    .filter(
      (candidate) =>
        candidate.id !== target.id &&
        candidate.categoryId === target.categoryId &&
        isSellable(candidate) &&
        (candidate.price ?? 0) > (target.price ?? 0),
    )
    .sort((a, b) => (a.price ?? 0) - (b.price ?? 0))
    .slice(0, limit)
    .map((candidate) => ({
      productId: candidate.id,
      productName: candidate.name,
      price: candidate.price ?? 0,
      currency,
      kind: 'premium_alternative' as const,
      reason: `A premium alternative in the same category at ${candidate.price ?? 0} ${currency}.`,
    }))
}

export function buildUpsellOptions(input: UpsellInput): UpsellOption[] {
  const currency = input.currency ?? 'NGN'
  const limit = input.limit ?? 5
  const options = [
    ...findVariantUpgrades(input.variants, input.target, currency),
    ...findPremiumAlternatives(input.catalog, input.target, currency, limit),
  ]
  return options.slice(0, limit)
}
