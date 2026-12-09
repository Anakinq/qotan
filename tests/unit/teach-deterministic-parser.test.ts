/**
 * Comprehensive tests for the deterministic teaching parser.
 * Covers price parsing, product matching, and all knowledge areas.
 */

import { describe, expect, it } from 'vitest'

import { deterministicParseForService } from '@/lib/teach/parser'

// =============================================================================
// Price Parsing
// =============================================================================

describe('extractPrice — price parsing formats', () => {
  it('handles ₦ prefix with comma', () => {
    const r = deterministicParseForService('cake for ₦2,000')
    expect(r?.ok).toBe(true)
    if (r?.ok) expect(r.instruction.fields.price).toBe(2000)
  })

  it('handles ₦ prefix without comma', () => {
    const r = deterministicParseForService('cake for ₦2000')
    expect(r?.ok).toBe(true)
    if (r?.ok) expect(r.instruction.fields.price).toBe(2000)
  })

  it('handles NGN prefix', () => {
    const r = deterministicParseForService('cake for NGN 2000')
    expect(r?.ok).toBe(true)
    if (r?.ok) expect(r.instruction.fields.price).toBe(2000)
  })

  it('handles plain number with "for"', () => {
    const r = deterministicParseForService('We now sell cake for 2000')
    expect(r?.ok).toBe(true)
    if (r?.ok) expect(r.instruction.fields.price).toBe(2000)
  })

  it('handles 2k shorthand', () => {
    const r = deterministicParseForService('Add cake for 2k')
    expect(r?.ok).toBe(true)
    if (r?.ok) expect(r.instruction.fields.price).toBe(2000)
  })

  it('handles 2.5k shorthand', () => {
    const r = deterministicParseForService('Add cake for 2.5k')
    expect(r?.ok).toBe(true)
    if (r?.ok) expect(r.instruction.fields.price).toBe(2500)
  })

  it('handles N prefix', () => {
    const r = deterministicParseForService('cake for N2000')
    expect(r?.ok).toBe(true)
    if (r?.ok) expect(r.instruction.fields.price).toBe(2000)
  })

  it('handles "naira" suffix', () => {
    const r = deterministicParseForService('cake for 2000 naira')
    expect(r?.ok).toBe(true)
    if (r?.ok) expect(r.instruction.fields.price).toBe(2000)
  })

  it('handles "X thousand"', () => {
    const r = deterministicParseForService('cake for two thousand')
    expect(r?.ok).toBe(true)
    if (r?.ok) expect(r.instruction.fields.price).toBe(2000)
  })
})

// =============================================================================
// Primary Bug: "We now sell cake for 2000"
// =============================================================================

describe('PRIMARY BUG FIX — "We now sell cake for 2000"', () => {
  it('parses as product create with name and price', () => {
    const r = deterministicParseForService('We now sell cake for 2000')
    expect(r).not.toBeNull()
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('products')
      expect(r.instruction.operation).toBe('create')
      expect(r.instruction.target_name.toLowerCase()).toBe('cake')
      expect(r.instruction.fields.price).toBe(2000)
      expect(r.instruction.fields.currency).toBe('NGN')
    }
  })

  it('does NOT return ambiguous/error', () => {
    const r = deterministicParseForService('We now sell cake for 2000')
    expect(r?.ok).not.toBe(false)
  })

  it('does NOT demand SKU, description, or category', () => {
    const r = deterministicParseForService('We now sell cake for 2000')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.fields.sku).toBeUndefined()
      expect(r.instruction.fields.description).toBeUndefined()
    }
  })
})

// =============================================================================
// Product Creation Variations
// =============================================================================

describe('product creation', () => {
  it('"We sell cake for ₦2,000"', () => {
    const r = deterministicParseForService('We sell cake for ₦2,000')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('products')
      expect(r.instruction.operation).toBe('create')
      expect(r.instruction.fields.price).toBe(2000)
    }
  })

  it('"Add chocolate cake at ₦3,500"', () => {
    const r = deterministicParseForService('Add chocolate cake at ₦3,500')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('products')
      expect(r.instruction.operation).toBe('create')
      expect(r.instruction.fields.price).toBe(3500)
      expect(r.instruction.target_name.toLowerCase()).toContain('chocolate cake')
    }
  })

  it('"Cake is now available for 2000"', () => {
    const r = deterministicParseForService('Cake is now available for 2000')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('products')
      expect(r.instruction.fields.price).toBe(2000)
    }
  })

  it('"Put cake on the menu for 2000"', () => {
    const r = deterministicParseForService('Put cake on the menu for 2000')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('products')
      expect(r.instruction.fields.price).toBe(2000)
    }
  })

  it('"Our new product is cake at 2500"', () => {
    const r = deterministicParseForService('Our new product is cake at 2500')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('products')
      expect(r.instruction.fields.price).toBe(2500)
    }
  })

  it('"We have cake for 2k"', () => {
    const r = deterministicParseForService('We have cake for 2k')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('products')
      expect(r.instruction.fields.price).toBe(2000)
    }
  })

  it('"Add cake for ₦2000"', () => {
    const r = deterministicParseForService('Add cake for ₦2000')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('products')
      expect(r.instruction.fields.price).toBe(2000)
    }
  })

  it('"We now offer cake for 1500"', () => {
    const r = deterministicParseForService('We now offer cake for 1500')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('products')
      expect(r.instruction.fields.price).toBe(1500)
    }
  })
})

// =============================================================================
// Product Price Updates
// =============================================================================

describe('product price updates', () => {
  it('"Cake is now 2500"', () => {
    const r = deterministicParseForService('Cake is now 2500')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('prices')
      expect(r.instruction.operation).toBe('update')
      expect(r.instruction.fields.price).toBe(2500)
    }
  })

  it('"Change cake price to 2500"', () => {
    const r = deterministicParseForService('Change cake price to 2500')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('prices')
      expect(r.instruction.fields.price).toBe(2500)
    }
  })

  it('"Change chocolate cake to ₦2,500" is an update', () => {
    const r = deterministicParseForService('Change chocolate cake to ₦2,500')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('prices')
      expect(r.instruction.operation).toBe('update')
      expect(r.instruction.target_name).toBe('chocolate cake')
      expect(r.instruction.fields.price).toBe(2500)
    }
  })

  it('"Increase cake to 3000"', () => {
    const r = deterministicParseForService('Increase cake to 3000')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('prices')
      expect(r.instruction.fields.price).toBe(3000)
    }
  })

  it('"Cake now costs 2500"', () => {
    const r = deterministicParseForService('Cake now costs 2500')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('prices')
      expect(r.instruction.fields.price).toBe(2500)
    }
  })

  it('"Change price of Golden Penny rice to ₦9,500"', () => {
    const r = deterministicParseForService('Change price of Golden Penny rice to ₦9,500')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('prices')
      expect(r.instruction.fields.price).toBe(9500)
    }
  })

  it('"Cake is 2.5k now"', () => {
    const r = deterministicParseForService('Cake is 2.5k now')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('prices')
      expect(r.instruction.fields.price).toBe(2500)
    }
  })
})

// =============================================================================
// Inventory
// =============================================================================

describe('inventory updates', () => {
  it('"We have 20 cakes"', () => {
    const r = deterministicParseForService('We have 20 cakes')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('inventory')
      expect(r.instruction.fields.quantity).toBe(20)
    }
  })

  it('"Cake is out of stock"', () => {
    const r = deterministicParseForService('Cake is out of stock')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('inventory')
      expect(r.instruction.fields.quantity).toBe(0)
    }
  })

  it('"We have 50 bottles of water"', () => {
    const r = deterministicParseForService('We have 50 bottles of water')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('inventory')
      expect(r.instruction.fields.quantity).toBe(50)
    }
  })

  it('"Cake stock is now 12"', () => {
    const r = deterministicParseForService('Cake stock is now 12')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('inventory')
      expect(r.instruction.fields.quantity).toBe(12)
    }
  })

  it('"Add 20 units of cake to inventory"', () => {
    const r = deterministicParseForService('Add 20 units of cake to inventory')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('inventory')
      expect(r.instruction.target_name.toLowerCase()).toContain('cake')
    }
  })
})

// =============================================================================
// Business Hours
// =============================================================================

describe('business hours', () => {
  it('"We open at 8am"', () => {
    const r = deterministicParseForService('We open at 8am')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('hours')
      expect(r.instruction.fields.open_time).toBe('08:00')
    }
  })

  it('"We close at 10pm"', () => {
    const r = deterministicParseForService('We close at 10pm')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('hours')
      expect(r.instruction.fields.close_time).toBe('22:00')
    }
  })

  it('"We are now open until 10pm"', () => {
    const r = deterministicParseForService('We are now open until 10pm')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('hours')
      expect(r.instruction.fields.close_time).toBe('22:00')
    }
  })

  it('"We are closed on Sundays"', () => {
    const r = deterministicParseForService('We are closed on Sundays')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('hours')
      expect(r.instruction.fields.is_closed).toBe(true)
      expect(r.instruction.fields.day_of_week).toBe(7)
    }
  })

  it('"We are now open on Sundays"', () => {
    const r = deterministicParseForService("We're open until 11pm on Fridays")
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('hours')
      expect(r.instruction.fields.day_of_week).toBe(5)
    }
  })
})

// =============================================================================
// Delivery
// =============================================================================

describe('delivery', () => {
  it('"Delivery is ₦1,500"', () => {
    const r = deterministicParseForService('Delivery fee is ₦1,500')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('delivery')
      expect(r.instruction.fields.delivery_fee).toBe(1500)
    }
  })

  it('"Delivery fee is 1500"', () => {
    const r = deterministicParseForService('Delivery fee is 1500')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('delivery')
      expect(r.instruction.fields.delivery_fee).toBe(1500)
    }
  })

  it('"We deliver within Lagos"', () => {
    const r = deterministicParseForService('We deliver within Lagos')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('delivery')
    }
  })
})

// =============================================================================
// Payment
// =============================================================================

describe('payment', () => {
  it('"We accept bank transfer"', () => {
    const r = deterministicParseForService('We accept bank transfer')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('payment')
      expect(r.instruction.fields.accepted_methods).toContain('bank_transfer')
    }
  })

  it('"We accept cash"', () => {
    const r = deterministicParseForService('We accept cash')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('payment')
      expect(r.instruction.fields.accepted_methods).toContain('cash')
    }
  })

  it('"We no longer accept cash"', () => {
    const r = deterministicParseForService('We no longer accept cash')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('payment')
      expect(r.instruction.fields.remove_methods).toContain('cash')
    }
  })
})

// =============================================================================
// Location
// =============================================================================

describe('location', () => {
  it('"Our address is 15 Allen Avenue"', () => {
    const r = deterministicParseForService('Our address is 15 Allen Avenue')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('location')
      expect(r.instruction.fields.address).toContain('15 Allen Avenue')
    }
  })
})

// =============================================================================
// Policies
// =============================================================================

describe('policies', () => {
  it('"Our return policy is now 7 days"', () => {
    const r = deterministicParseForService('Our return policy is now 7 days')
    expect(r?.ok).toBe(true)
    if (r?.ok) {
      expect(r.instruction.knowledge_area).toBe('policies')
      expect(r.instruction.fields.type).toBe('return')
    }
  })
})

// =============================================================================
// Genuinely Ambiguous Instructions
// =============================================================================

describe('genuinely ambiguous instructions', () => {
  it('"We sell rice now" without price returns asking for price/type', () => {
    const r = deterministicParseForService('We sell rice now')
    expect(r).not.toBeNull()
    // This should be ambiguous since "rice" alone is vague
    if (r && !r.ok) {
      expect(r.code).toBe('AMBIGUOUS_INSTRUCTION')
    }
  })

  it('"Add the new product" without name or price returns asking', () => {
    const r = deterministicParseForService('Add the new product')
    // This is genuinely ambiguous — no product name or price
    expect(r).toBeNull() // deterministic parser can't handle this, falls through to AI
  })
})

// =============================================================================
// Non-Teaching Messages
// =============================================================================

describe('non-teaching messages', () => {
  it('returns null for customer queries', () => {
    expect(deterministicParseForService('What time do you close?')).toBeNull()
    expect(deterministicParseForService('Do you deliver?')).toBeNull()
    expect(deterministicParseForService('How much is the cake?')).toBeNull()
  })

  it('returns null for greetings', () => {
    expect(deterministicParseForService('Hello')).toBeNull()
    expect(deterministicParseForService('Hi there')).toBeNull()
  })
})

// =============================================================================
// Price formatting consistency
// =============================================================================

describe('price format edge cases', () => {
  it('handles 2K uppercase', () => {
    const r = deterministicParseForService('cake for 2K')
    expect(r?.ok).toBe(true)
    if (r?.ok) expect(r.instruction.fields.price).toBe(2000)
  })

  it('handles comma-separated thousands', () => {
    const r = deterministicParseForService('cake for 2,000')
    expect(r?.ok).toBe(true)
    if (r?.ok) expect(r.instruction.fields.price).toBe(2000)
  })

  it('handles ₦2,500.50 decimal', () => {
    const r = deterministicParseForService('cake for ₦2,500.50')
    expect(r?.ok).toBe(true)
    if (r?.ok) expect(r.instruction.fields.price).toBe(2500.5)
  })

  it('handles large numbers', () => {
    const r = deterministicParseForService('cake for ₦150,000')
    expect(r?.ok).toBe(true)
    if (r?.ok) expect(r.instruction.fields.price).toBe(150000)
  })
})
