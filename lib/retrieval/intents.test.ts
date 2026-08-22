import { describe, expect, it } from 'vitest'

import { classifyQuery, INTENT_SOURCES, QUERY_INTENTS } from './intents'

describe('classifyQuery', () => {
  it('classifies product price questions', () => {
    expect(classifyQuery('How much is the jollof rice?')).toBe('PRODUCT_PRICE')
    expect(classifyQuery('What is the price of a large pepperoni pizza?')).toBe('PRODUCT_PRICE')
    expect(classifyQuery('How much does it cost?')).toBe('PRODUCT_PRICE')
  })

  it('classifies product availability questions', () => {
    expect(classifyQuery('Do you have beef stew in stock?')).toBe('PRODUCT_AVAILABILITY')
    expect(classifyQuery('Is the small chops available?')).toBe('PRODUCT_AVAILABILITY')
    expect(classifyQuery('Are your moin moin in stock today?')).toBe('PRODUCT_AVAILABILITY')
  })

  it('classifies general product information', () => {
    expect(classifyQuery('Can you tell me about your samosas?')).toBe('PRODUCT_INFORMATION')
    expect(classifyQuery('Do you carry vegan options?')).toBe('PRODUCT_INFORMATION')
  })

  it('classifies recommendation questions (Phase 6)', () => {
    expect(classifyQuery('What is your most popular dish?')).toBe('PRODUCT_RECOMMENDATION')
    expect(classifyQuery('What do you recommend?')).toBe('PRODUCT_RECOMMENDATION')
    expect(classifyQuery('What goes well with your jollof rice?')).toBe('PRODUCT_RECOMMENDATION')
    expect(classifyQuery('Customers who bought your shawarma also bought what?')).toBe('PRODUCT_RECOMMENDATION')
  })

  it('classifies alternative questions (Phase 6)', () => {
    expect(classifyQuery('Is there anything cheaper?')).toBe('PRODUCT_ALTERNATIVE')
    expect(classifyQuery('Do you have a more affordable option?')).toBe('PRODUCT_ALTERNATIVE')
    expect(classifyQuery('Can I get something similar instead?')).toBe('PRODUCT_ALTERNATIVE')
  })

  it('classifies business hours questions', () => {
    expect(classifyQuery('What are your opening hours?')).toBe('BUSINESS_HOURS')
    expect(classifyQuery('Are you open on Sundays?')).toBe('BUSINESS_HOURS')
    expect(classifyQuery('What time do you close?')).toBe('BUSINESS_HOURS')
    expect(classifyQuery('Do you open on public holidays?')).toBe('BUSINESS_HOURS')
  })

  it('classifies delivery questions', () => {
    expect(classifyQuery('Do you deliver?')).toBe('DELIVERY')
    expect(classifyQuery('How much is delivery to Ikeja?')).toBe('DELIVERY')
    expect(classifyQuery('What are your delivery charges?')).toBe('DELIVERY')
    expect(classifyQuery('Do you offer pickup?')).toBe('DELIVERY')
  })

  it('classifies payment questions', () => {
    expect(classifyQuery('What payment methods do you accept?')).toBe('PAYMENT')
    expect(classifyQuery('Can I pay by transfer?')).toBe('PAYMENT')
    expect(classifyQuery('Do you accept card payments?')).toBe('PAYMENT')
  })

  it('classifies return policy questions', () => {
    expect(classifyQuery('What is your return policy?')).toBe('RETURN_POLICY')
    expect(classifyQuery('Can I return an item?')).toBe('RETURN_POLICY')
    expect(classifyQuery('Do you offer refunds?')).toBe('RETURN_POLICY')
  })

  it('classifies FAQ questions', () => {
    expect(classifyQuery('How does your service work?')).toBe('FAQ')
    expect(classifyQuery('Can I make a reservation?')).toBe('FAQ')
    expect(classifyQuery('What should I know before visiting?')).toBe('FAQ')
  })

  it('classifies general business information questions', () => {
    expect(classifyQuery('Tell me about your business.')).toBe('GENERAL_BUSINESS_INFORMATION')
    expect(classifyQuery('Who are you?')).toBe('GENERAL_BUSINESS_INFORMATION')
    expect(classifyQuery('Where are you located?')).toBe('GENERAL_BUSINESS_INFORMATION')
    expect(classifyQuery('What is your contact email?')).toBe('GENERAL_BUSINESS_INFORMATION')
  })

  it('classifies order status questions', () => {
    expect(classifyQuery('What is the status of my order QTN-20240715-00123?')).toBe('ORDER_STATUS')
    expect(classifyQuery('Where is my order?')).toBe('ORDER_STATUS')
    expect(classifyQuery('Has my order arrived?')).toBe('ORDER_STATUS')
    expect(classifyQuery('When will my order be ready?')).toBe('ORDER_STATUS')
  })

  it('classifies order information questions', () => {
    expect(classifyQuery('I want to check my order QTN-20240715-00123')).toBe('ORDER_INFORMATION')
    expect(classifyQuery('How can I place an order?')).toBe('ORDER_INFORMATION')
  })

  it('classifies ambiguous or empty input as UNKNOWN', () => {
    expect(classifyQuery('')).toBe('UNKNOWN')
    expect(classifyQuery(undefined as unknown as string)).toBe('UNKNOWN')
    expect(classifyQuery(null as unknown as string)).toBe('UNKNOWN')
    expect(classifyQuery('qwzx vvbk')).toBe('UNKNOWN')
  })

  it('routes general-knowledge questions through the question-word FAQ catch-all', () => {
    // Long-standing classifier design: any question word lands on FAQ. Nothing
    // matches in retrieval, so the FAQ template returns handled:false and the
    // turn escalates to AI — asserted end-to-end in
    // tests/unit/deterministic-zero-ai.test.ts.
    expect(classifyQuery('What is the capital of France?')).toBe('FAQ')
  })

  it('classifies whole-message greetings deterministically', () => {
    expect(classifyQuery('hi')).toBe('GREETING')
    expect(classifyQuery('hello')).toBe('GREETING')
    expect(classifyQuery('hey')).toBe('GREETING')
    expect(classifyQuery('good morning')).toBe('GREETING')
    expect(classifyQuery('good afternoon')).toBe('GREETING')
    expect(classifyQuery('good evening')).toBe('GREETING')
    expect(classifyQuery('thanks')).toBe('GREETING')
    expect(classifyQuery('thank you')).toBe('GREETING')
    expect(classifyQuery('goodbye')).toBe('GREETING')
    expect(classifyQuery('bye')).toBe('GREETING')
    expect(classifyQuery('okay')).toBe('GREETING')
    expect(classifyQuery('ok')).toBe('GREETING')
  })

  it('does not swallow mixed messages as greetings', () => {
    expect(classifyQuery('hi, do you have jollof?')).not.toBe('GREETING')
    expect(classifyQuery('this is high quality')).not.toBe('GREETING')
    expect(classifyQuery('HIV testing')).not.toBe('GREETING')
    expect(classifyQuery('okay, how much is jollof?')).toBe('PRODUCT_PRICE')
    expect(classifyQuery('thanks, what are your opening hours?')).toBe('BUSINESS_HOURS')
    expect(classifyQuery('no thanks')).not.toBe('GREETING')
  })

  it('handles non-string input defensively', () => {
    expect(classifyQuery(undefined as unknown as string)).toBe('UNKNOWN')
    expect(classifyQuery(null as unknown as string)).toBe('UNKNOWN')
  })
})

describe('INTENT_SOURCES routing table', () => {
  it('covers every declared intent', () => {
    for (const intent of QUERY_INTENTS) {
      expect(INTENT_SOURCES[intent]).toBeDefined()
    }
  })

  it('only references known retrieval sources', () => {
    const known = new Set([
      'products',
      'inventory',
      'profile',
      'hours',
      'delivery',
      'payment',
      'faqs',
      'policies',
      'knowledge',
      'customer',
      'orders',
      'recommendations',
      'customer_intelligence',
    ])
    for (const intent of QUERY_INTENTS) {
      for (const source of INTENT_SOURCES[intent]) {
        expect(known.has(source)).toBe(true)
      }
    }
  })

  it('never retrieves order data without an order intent', () => {
    const nonOrderIntents = QUERY_INTENTS.filter((i) => i !== 'ORDER_STATUS' && i !== 'ORDER_INFORMATION')
    for (const intent of nonOrderIntents) {
      expect(INTENT_SOURCES[intent]).not.toContain('orders')
      expect(INTENT_SOURCES[intent]).not.toContain('customer')
    }
  })
})
