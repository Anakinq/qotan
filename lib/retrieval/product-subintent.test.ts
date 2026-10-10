import { describe, expect, it } from 'vitest'

import {
  classifyProductSubIntent,
  computeSignals,
  detectPriceConstraint,
  detectQuantity,
  type ProductSubIntent,
  type ProductSignals,
} from './product-subintent'

const PRODUCT_NAMES = ['Cake', 'Burger', 'Shawarma']

function signals(overrides: Partial<ProductSignals>): ProductSignals {
  return {
    meaningfulTerms: [],
    domainTermsMatched: [],
    productNameMatch: false,
    priceConstraint: null,
    quantity: null,
    ...overrides,
  }
}

describe('detectPriceConstraint', () => {
  it('detects superlatives', () => {
    expect(detectPriceConstraint('cheapest thing?')).toEqual({ type: 'superlative' })
    expect(detectPriceConstraint('most expensive item')).toEqual({ type: 'superlative' })
    expect(detectPriceConstraint('most affordable option')).toEqual({ type: 'superlative' })
  })

  it('detects under constraints', () => {
    expect(detectPriceConstraint('under 3000')).toEqual({ type: 'under', value: 3000 })
    expect(detectPriceConstraint('below₦5000')).toEqual({ type: 'under', value: 5000 })
    expect(detectPriceConstraint('less than 10000')).toEqual({ type: 'under', value: 10000 })
  })

  it('detects over constraints', () => {
    expect(detectPriceConstraint('over 3000')).toEqual({ type: 'over', value: 3000 })
    expect(detectPriceConstraint('above 5k')).toEqual({ type: 'over', value: 5000 })
    expect(detectPriceConstraint('more than 10000')).toEqual({ type: 'over', value: 10000 })
  })

  it('detects exact constraints', () => {
    expect(detectPriceConstraint('exactly 3000')).toEqual({ type: 'exact', value: 3000 })
    expect(detectPriceConstraint('₦5000')).toEqual({ type: 'exact', value: 5000 })
  })

  it('returns null for non-price queries', () => {
    expect(detectPriceConstraint('hello')).toBeNull()
    expect(detectPriceConstraint('what do we sell?')).toBeNull()
    expect(detectPriceConstraint('how much is cake?')).toBeNull()
  })
})

describe('detectQuantity', () => {
  it('detects word-based quantities', () => {
    expect(detectQuantity('two cakes')).toBe(2)
    expect(detectQuantity('three of those')).toBe(3)
    expect(detectQuantity('How much are five burgers?')).toBe(5)
  })

  it('detects digit-based quantities', () => {
    expect(detectQuantity('2 cakes')).toBe(2)
    expect(detectQuantity('10x')).toBe(10)
  })

  it('returns null for no quantity', () => {
    expect(detectQuantity('hello')).toBeNull()
    expect(detectQuantity('what do we sell?')).toBeNull()
    expect(detectQuantity('cake')).toBeNull()
  })
})

describe('classifyProductSubIntent', () => {
  it('returns AMBIGUOUS when productNameMatch is true but meaningfulTerms is empty', () => {
    expect(classifyProductSubIntent(signals({ productNameMatch: true }))).toBe('AMBIGUOUS')
  })

  it('returns FILTER when priceConstraint is present', () => {
    expect(classifyProductSubIntent(signals({ priceConstraint: { type: 'under', value: 3000 } }))).toBe('FILTER')
    expect(classifyProductSubIntent(signals({ priceConstraint: { type: 'superlative' } }))).toBe('FILTER')
  })

  it('returns CALCULATION when quantity and productNameMatch', () => {
    expect(classifyProductSubIntent(signals({ quantity: 2, productNameMatch: true }))).toBe('CALCULATION')
  })

  it('returns CATALOG_BROWSE when all meaningful terms are domain terms', () => {
    expect(classifyProductSubIntent(signals({ meaningfulTerms: ['sell'], domainTermsMatched: ['sell'] }))).toBe('CATALOG_BROWSE')
    expect(classifyProductSubIntent(signals({ meaningfulTerms: ['menu'], domainTermsMatched: ['menu'] }))).toBe('CATALOG_BROWSE')
    expect(classifyProductSubIntent(signals({ meaningfulTerms: ['products'], domainTermsMatched: ['products'] }))).toBe('CATALOG_BROWSE')
  })

  it('returns CATALOG_BROWSE when all meaningful terms are multiple domain terms', () => {
    expect(classifyProductSubIntent(signals({ meaningfulTerms: ['sell', 'menu'], domainTermsMatched: ['sell', 'menu'] }))).toBe('CATALOG_BROWSE')
  })

  it('returns AMBIGUOUS when no meaningful terms and no domain terms', () => {
    expect(classifyProductSubIntent(signals({ meaningfulTerms: [], domainTermsMatched: [] }))).toBe('AMBIGUOUS')
  })

  it('returns SPECIFIC_LOOKUP when terms exist but none matched a product', () => {
    expect(classifyProductSubIntent(signals({ meaningfulTerms: ['xyz'] }))).toBe('SPECIFIC_LOOKUP')
  })

  it('SPECIFIC_LOOKUP does NOT take priority over FILTER when both present', () => {
    // FILTER (priceConstraint) takes priority per the spec
    expect(classifyProductSubIntent(signals({
      productNameMatch: true,
      priceConstraint: { type: 'under', value: 3000 },
    }))).toBe('FILTER')
  })

  it('FILTER takes priority over CALCULATION when priceConstraint present', () => {
    expect(classifyProductSubIntent(signals({
      quantity: 2,
      productNameMatch: true,
      priceConstraint: { type: 'under', value: 3000 },
    }))).toBe('FILTER')
  })
})

describe('computeSignals integration', () => {
  it('"What do we sell?" → CATALOG_BROWSE', () => {
    const sig = computeSignals('What do we sell?', PRODUCT_NAMES)
    const intent = classifyProductSubIntent(sig)
    expect(intent).toBe('CATALOG_BROWSE')
    // "sell" survives stop-word removal (it's a domain term, not a stop word)
    expect(sig.meaningfulTerms).toContain('sell')
    expect(sig.domainTermsMatched).toContain('sell')
  })

  it('"How much is cake?" → SPECIFIC_LOOKUP', () => {
    const sig = computeSignals('How much is cake?', PRODUCT_NAMES)
    const intent = classifyProductSubIntent(sig)
    expect(intent).toBe('SPECIFIC_LOOKUP')
    expect(sig.productNameMatch).toBe(true)
  })

  it('"What do you have under 3000?" → FILTER', () => {
    const sig = computeSignals('What do you have under 3000?', PRODUCT_NAMES)
    const intent = classifyProductSubIntent(sig)
    expect(intent).toBe('FILTER')
    expect(sig.priceConstraint).toEqual({ type: 'under', value: 3000 })
  })

  it('"How much are 2 cakes?" → CALCULATION', () => {
    const sig = computeSignals('How much are 2 cakes?', PRODUCT_NAMES)
    const intent = classifyProductSubIntent(sig)
    expect(intent).toBe('CALCULATION')
    expect(sig.quantity).toBe(2)
    expect(sig.productNameMatch).toBe(true)
  })

  it('"I want something." → AMBIGUOUS', () => {
    const sig = computeSignals('I want something.', PRODUCT_NAMES)
    const intent = classifyProductSubIntent(sig)
    expect(intent).toBe('AMBIGUOUS')
  })

  it('"What products do you have?" → CATALOG_BROWSE', () => {
    const sig = computeSignals('What products do you have?', PRODUCT_NAMES)
    const intent = classifyProductSubIntent(sig)
    expect(intent).toBe('CATALOG_BROWSE')
    expect(sig.domainTermsMatched).toContain('products')
  })

  it('"What\'s on the menu?" → CATALOG_BROWSE', () => {
    const sig = computeSignals("What's on the menu?", PRODUCT_NAMES)
    const intent = classifyProductSubIntent(sig)
    expect(intent).toBe('CATALOG_BROWSE')
    expect(sig.domainTermsMatched).toContain('menu')
  })

  it('"What\'s the cheapest thing?" → FILTER', () => {
    const sig = computeSignals("What's the cheapest thing?", PRODUCT_NAMES)
    const intent = classifyProductSubIntent(sig)
    expect(intent).toBe('FILTER')
    expect(sig.priceConstraint).toEqual({ type: 'superlative' })
  })

  it('"Do you have cake?" → SPECIFIC_LOOKUP', () => {
    const sig = computeSignals('Do you have cake?', PRODUCT_NAMES)
    const intent = classifyProductSubIntent(sig)
    expect(intent).toBe('SPECIFIC_LOOKUP')
  })
})
