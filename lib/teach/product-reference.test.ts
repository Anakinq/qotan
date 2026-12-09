import { describe, expect, it } from 'vitest'

import { resolveProductReference, rewriteProductReference } from './product-reference'

const products = [
  { id: 'cake', name: 'Chocolate Cake' },
  { id: 'vanilla', name: 'Vanilla Cake' },
  { id: 'bread', name: 'Milk Bread' },
]

describe('product reference resolution', () => {
  it('resolves pronouns using the latest unique product discussion', () => {
    const result = resolveProductReference('Change its price to ₦2,500', [
      { role: 'assistant', content: 'Chocolate Cake costs ₦2,000.' },
    ], products)
    expect(result).toEqual({ kind: 'resolved', product: products[0] })
  })

  it('resolves ordinal references from the last product list', () => {
    const result = resolveProductReference('Change the second one’s price to ₦3,000', [
      { role: 'assistant', content: 'We have Chocolate Cake and Vanilla Cake.' },
    ], products)
    expect(result).toEqual({ kind: 'resolved', product: products[1] })
    expect(rewriteProductReference('Change the second one’s price to 3000', 'Vanilla Cake'))
      .toBe('change price of Vanilla Cake to 3000')
  })

  it('returns ambiguity rather than selecting among multiple cakes', () => {
    const result = resolveProductReference('Change the cake price to ₦2,500', [], products)
    expect(result).toMatchObject({ kind: 'ambiguous', products: [products[0], products[1]] })
  })

  it('does not resolve pronouns when history contains competing products', () => {
    const result = resolveProductReference('Change its price to ₦2,500', [
      { role: 'assistant', content: 'Chocolate Cake costs ₦2,000 and Vanilla Cake costs ₦2,500.' },
    ], products)
    expect(result).toMatchObject({ kind: 'ambiguous' })
  })
})
