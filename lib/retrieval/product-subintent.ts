/**
 * Product sub-intent classification — determines what kind of product-related
 * question the customer is asking, using structural signals rather than
 * phrase-matching regex lists.
 *
 * This is a single-intent classifier. Compound messages (e.g. "How much are
 * 2 cakes under ₦5,000?") resolve to the first matching rule. This is
 * accepted for this pass; compound parsing is a known follow-up item.
 *
 * Conversation-anchor / follow-up resolution is explicitly out of scope.
 * Messages needing conversation memory (no product term, no domain term, no
 * numeric signal) degrade to AMBIGUOUS and fall through to the LLM path.
 */

import { extractMeaningfulTerms, PRODUCT_IDENTITY_TERMS } from './matching'

/** Terms that signal the user wants to browse the full catalog, not a specific product. */
const CATALOG_SIGNAL_TERMS: ReadonlySet<string> = new Set([
  'sell', 'selling', 'sold', 'carry', 'carries', 'menu',
  'product', 'products', 'item', 'items', 'stock',
  'available', 'availability',
])

export type ProductSubIntent =
  | 'SPECIFIC_LOOKUP'
  | 'CATALOG_BROWSE'
  | 'FILTER'
  | 'CALCULATION'
  | 'AMBIGUOUS'

export interface ProductSignals {
  meaningfulTerms: string[]
  domainTermsMatched: string[]
  productNameMatch: boolean
  priceConstraint: PriceConstraint | null
  quantity: number | null
}

export interface PriceConstraint {
  type: 'under' | 'over' | 'exact' | 'superlative'
  value?: number
}

/**
 * Detect a price constraint in the raw query text. This is the ONE permitted
 * regex-based detection — it's a closed syntactic category (comparators,
 * numbers, superlatives), not an open-ended list of phrasing synonyms.
 *
 * Superlatives (cheapest / most expensive) resolve as ORDER BY price with no
 * numeric bound, which the template layer handles via LIMIT 1.
 */
export function detectPriceConstraint(rawQuery: string): PriceConstraint | null {
  const normalized = String(rawQuery ?? '')
    .toLowerCase()
    .replace(/[''`]/g, '')
    .replace(/[^a-z0-9₦%]+/g, ' ')
    .trim()

  // Superlatives: "cheapest", "most expensive", "most affordable"
  const superlativeMatch = /\b(cheapest|most\s+(?:expensive|costly|pricey|affordable))\b/i.exec(normalized)
  if (superlativeMatch) {
    return { type: 'superlative' }
  }

  /** Parse number string, handling optional 'k' suffix (5k → 5000). */
  function parseNum(s: string): number {
    const clean = s.replace(/,/g, '')
    if (/k$/i.test(clean)) {
      const n = Number(clean.slice(0, -1))
      return Number.isFinite(n) ? Math.round(n * 1000) : NaN
    }
    return Number(clean)
  }

  // "under 3000", "below₦5k", "less than 10000" — \s* allows no space before ₦
  const underMatch = /\b(?:under|below|less\s+than|cheaper\s+than)\s*(?:₦\s*)?(\d[\d,]*\.?\d*k?)\b/i.exec(normalized)
  if (underMatch) {
    const value = parseNum(underMatch[1])
    if (Number.isFinite(value) && value > 0) return { type: 'under', value }
  }

  // "over 3000", "above 5k", "more than 10000", "greater than"
  const overMatch = /\b(?:over|above|more\s+than|greater\s+than|at\s+least)\s*(?:₦\s*)?(\d[\d,]*\.?\d*k?)\b/i.exec(normalized)
  if (overMatch) {
    const value = parseNum(overMatch[1])
    if (Number.isFinite(value) && value > 0) return { type: 'over', value }
  }

  // "exactly 3000", "price is 5000"
  const exactMatch = /\b(?:exactly|price\s+(?:is|=))\s*(?:₦\s*)?(\d[\d,]*\.?\d*k?)\b/i.exec(normalized)
  if (exactMatch) {
    const value = parseNum(exactMatch[1])
    if (Number.isFinite(value) && value > 0) return { type: 'exact', value }
  }

  // Bare currency: "₦3000", "₦5k"
  const currencyMatch = /₦\s*(\d[\d,]*\.?\d*k?)/i.exec(normalized)
  if (currencyMatch) {
    const value = parseNum(currencyMatch[1])
    if (Number.isFinite(value) && value > 0) return { type: 'exact', value }
  }

  return null
}

/**
 * Detect a leading or embedded quantity in the query.
 * "2 cakes", "two of those", "3x", "how much are 2 cakes" → 2, 2, 3, 2
 */
export function detectQuantity(rawQuery: string): number | null {
  const normalized = String(rawQuery ?? '')
    .toLowerCase()
    .replace(/[''`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()

  // Word-based numbers
  const wordNumbers: Record<string, number> = {
    one: 1, two: 2, three: 3, four: 4, five: 5,
    six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  }
  const wordMatch = normalized.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/)
  if (wordMatch) return wordNumbers[wordMatch[1]]

  // Digit-based with suffix: "2x", "2 of"
  const digitSuffixMatch = normalized.match(/\b(\d+)\s*(?:x\b|of\b)/)
  if (digitSuffixMatch) {
    const n = Number(digitSuffixMatch[1])
    if (Number.isFinite(n) && n > 0 && n <= 100) return n
  }

  // Embedded digit followed by word: "2 cakes", "how much are 2 cakes"
  const digitWordMatch = normalized.match(/\b(\d+)\s+[a-z]/)
  if (digitWordMatch) {
    const n = Number(digitWordMatch[1])
    if (Number.isFinite(n) && n > 0 && n <= 100) return n
  }

  return null
}

/**
 * Compute all signals from the raw query and product catalog.
 */
export function computeSignals(
  rawQuery: string,
  productNames: string[],
): ProductSignals {
  const meaningfulTerms = extractMeaningfulTerms(rawQuery)

  const domainTermsMatched = meaningfulTerms.filter(
    (term) => PRODUCT_IDENTITY_TERMS.has(term),
  )

  const normalizedQuery = String(rawQuery ?? '')
    .toLowerCase()
    .replace(/[''`]/g, '')
    .replace(/[^a-z0-9₦%]+/g, ' ')
    .trim()

  const productNameMatch = productNames.some((name) => {
    const normalizedName = name.toLowerCase()
    // Direct containment: term inside product name or vice versa
    if (meaningfulTerms.some((term) => normalizedName.includes(term) || term.includes(normalizedName))) return true
    // Plural form: strip trailing 's' from term and check again
    if (meaningfulTerms.some((term) => {
      const stripped = term.endsWith('s') ? term.slice(0, -1) : term
      return stripped !== term && normalizedName.includes(stripped)
    })) return true
    // Full query contains product name
    if (normalizedQuery.includes(normalizedName)) return true
    return false
  })

  return {
    meaningfulTerms,
    domainTermsMatched,
    productNameMatch,
    priceConstraint: detectPriceConstraint(rawQuery),
    quantity: detectQuantity(rawQuery),
  }
}

/**
 * Classify the product sub-intent based on structural signals.
 *
 * Decision order (first match wins):
 * 1. priceConstraint → FILTER
 * 2. quantity AND productNameMatch → CALCULATION
 * 3. meaningful terms exist AND all are catalog-signal terms → CATALOG_BROWSE
 * 4. no meaningful terms → AMBIGUOUS
 * 5. meaningful terms exist AND productNameMatch → SPECIFIC_LOOKUP
 * 6. else (terms exist but none matched a product) → SPECIFIC_LOOKUP
 *    (search will legitimately return zero results — that's a correct
 *    "product not found" outcome, not a bug)
 */
export function classifyProductSubIntent(signals: ProductSignals): ProductSubIntent {
  if (signals.priceConstraint !== null) return 'FILTER'
  if (signals.quantity !== null && signals.productNameMatch) return 'CALCULATION'
  // ALL meaningful terms are catalog-signal words (e.g. "sell", "menu", "products") — catalog browse
  const allCatalogSignals = signals.meaningfulTerms.length > 0
    && signals.meaningfulTerms.every((t) => CATALOG_SIGNAL_TERMS.has(t))
  if (allCatalogSignals) return 'CATALOG_BROWSE'
  if (signals.meaningfulTerms.length === 0) return 'AMBIGUOUS'
  if (signals.productNameMatch) return 'SPECIFIC_LOOKUP'
  return 'SPECIFIC_LOOKUP'
}
