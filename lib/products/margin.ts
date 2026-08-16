/**
 * Product margin derivation (Phase 6).
 *
 * Margins are ALWAYS derived — never stored. Unknown cost stays unknown:
 * a product with no cost price has no margin, and the pipeline must not
 * fabricate one. Cost price is business-sensitive internal data and must
 * never be placed in customer-facing AI context.
 */

export interface Margin {
  /** The recorded cost input; null when unknown. */
  costPrice: number | null
  /** The selling price the margin is computed against. */
  sellingPrice: number
  /** sellingPrice - costPrice; null when cost is unknown. */
  grossMarginAmount: number | null
  /** (sellingPrice - costPrice) / sellingPrice * 100; null when cost unknown. */
  grossMarginPct: number | null
}

export function deriveMargin(costPrice: number | null | undefined, sellingPrice: number): Margin {
  const cost = costPrice === undefined || costPrice === null ? null : costPrice
  if (cost === null) {
    return { costPrice: null, sellingPrice, grossMarginAmount: null, grossMarginPct: null }
  }
  const grossMarginAmount = sellingPrice - cost
  const grossMarginPct = sellingPrice > 0 ? (grossMarginAmount / sellingPrice) * 100 : null
  return { costPrice: cost, sellingPrice, grossMarginAmount, grossMarginPct }
}

/** Effective selling price for a variant: variant price or the parent's. */
export function effectiveVariantPrice(
  variant: { price: number | null | undefined },
  parentPrice: number,
): number {
  return variant.price === null || variant.price === undefined ? parentPrice : variant.price
}
