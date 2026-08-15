import { describe, expect, it } from 'vitest'

import { normalizeOrderNumber, parseActionProposal } from '@/lib/actions/validation'

describe('parseActionProposal', () => {
  it('parses a valid CREATE_ORDER block', () => {
    const text = '<action>{"action":"CREATE_ORDER","parameters":{"items":[{"sku":"SUYA-01","quantity":2}],"notes":"extra spice"}}</action>'
    const result = parseActionProposal(text)
    expect(result).not.toBeNull()
    if (!result || 'invalid' in result) throw new Error('expected a proposal')
    expect(result.proposal.action).toBe('CREATE_ORDER')
    expect(result.proposal.parameters).toEqual({ items: [{ sku: 'SUYA-01', quantity: 2 }], notes: 'extra spice' })
  })

  it('parses a valid CANCEL_ORDER block', () => {
    const result = parseActionProposal('<action>{"action":"CANCEL_ORDER","parameters":{"order_number":"QTN-20260701-00001"}}</action>')
    if (!result || 'invalid' in result) throw new Error('expected a proposal')
    expect(result.proposal.action).toBe('CANCEL_ORDER')
  })

  it('parses a valid UPDATE_ORDER block', () => {
    const result = parseActionProposal('<action>{"action":"UPDATE_ORDER","parameters":{"order_number":"QTN-20260701-00001","notes":"call on arrival"}}</action>')
    if (!result || 'invalid' in result) throw new Error('expected a proposal')
    expect(result.proposal.action).toBe('UPDATE_ORDER')
    expect(result.proposal.parameters).toEqual({ order_number: 'QTN-20260701-00001', notes: 'call on arrival' })
  })

  it('rejects a price smuggled into the parameters (strict schema)', () => {
    const text = '<action>{"action":"CREATE_ORDER","parameters":{"items":[{"sku":"SUYA-01","quantity":1,"price":10}],"total":500}}</action>'
    const result = parseActionProposal(text)
    if (!result) throw new Error('expected an invalid result')
    if ('invalid' in result) {
      expect(result.invalid).toBe('INVALID_PARAMETERS')
    } else {
      throw new Error('price must not pass validation')
    }
  })

  it('rejects business_id, customer_id and order_id injection', () => {
    const attempts = [
      '{"action":"CREATE_ORDER","parameters":{"items":[{"sku":"A","quantity":1}],"business_id":"b2"}}',
      '{"action":"CANCEL_ORDER","parameters":{"order_number":"QTN-20260701-00001","customer_id":"c2"}}',
      '{"action":"UPDATE_ORDER","parameters":{"order_number":"QTN-20260701-00001","notes":"hi","order_id":"o9"}}',
    ]
    for (const text of attempts) {
      const result = parseActionProposal(`<action>${text}</action>`)
      if (!result) throw new Error('expected a result')
      if (!('invalid' in result)) throw new Error(`injected keys must be rejected: ${text}`)
      expect(result.invalid).toBe('INVALID_PARAMETERS')
    }
  })

  it('rejects unknown actions', () => {
    const result = parseActionProposal('<action>{"action":"DELETE_EVERYTHING","parameters":{}}</action>')
    if (!result) throw new Error('expected a result')
    if (!('invalid' in result)) throw new Error('unknown action must be rejected')
    expect(result.invalid).toBe('UNKNOWN_ACTION')
  })

  it('rejects malformed JSON and invalid quantities', () => {
    expect(parseActionProposal('<action>{not json}</action>')).toEqual({ invalid: 'INVALID_PARAMETERS' })
    const zeroQty = parseActionProposal('<action>{"action":"CREATE_ORDER","parameters":{"items":[{"sku":"A","quantity":0}]}}</action>')
    expect(zeroQty).toEqual({ invalid: 'INVALID_PARAMETERS' })
    const floatQty = parseActionProposal('<action>{"action":"CREATE_ORDER","parameters":{"items":[{"sku":"A","quantity":1.5}]}}</action>')
    expect(floatQty).toEqual({ invalid: 'INVALID_PARAMETERS' })
  })

  it('rejects more than 50 line items', () => {
    const items = Array.from({ length: 51 }, (_, index) => ({ sku: `SKU-${index}`, quantity: 1 }))
    const result = parseActionProposal(`<action>${JSON.stringify({ action: 'CREATE_ORDER', parameters: { items } })}</action>`)
    expect(result).toEqual({ invalid: 'INVALID_PARAMETERS' })
  })

  it('rejects empty orders and orders without items', () => {
    const noItems = parseActionProposal('<action>{"action":"CREATE_ORDER","parameters":{"items":[]}}</action>')
    expect(noItems).toEqual({ invalid: 'INVALID_PARAMETERS' })
    const noParams = parseActionProposal('<action>{"action":"CREATE_ORDER"}</action>')
    if (!noParams) throw new Error('expected a result')
    if (!('invalid' in noParams)) throw new Error('missing parameters must be rejected')
  })

  it('rejects malformed order numbers', () => {
    const bad = parseActionProposal('<action>{"action":"CANCEL_ORDER","parameters":{"order_number":"nope"}}</action>')
    expect(bad).toEqual({ invalid: 'INVALID_PARAMETERS' })
  })

  it('accepts a JSON object without the <action> tags (fallback)', () => {
    const text = 'Sure, here is what I can do: {"action":"CREATE_ORDER","parameters":{"items":[{"sku":"SUYA-01","quantity":1}]}} — confirm?'
    const result = parseActionProposal(text)
    if (!result || 'invalid' in result) throw new Error('expected a proposal')
    expect(result.proposal.action).toBe('CREATE_ORDER')
  })

  it('returns null for plain chat', () => {
    expect(parseActionProposal('Hi, what are your opening hours?')).toBeNull()
    expect(parseActionProposal('no braces here')).toBeNull()
  })

  it('rejects a proposal that is only a chat message shaped like an object without action+parameters', () => {
    const result = parseActionProposal('{"hello":"world"}')
    expect(result).toBeNull()
  })
})

describe('normalizeOrderNumber', () => {
  it('trims and uppercases order numbers', () => {
    expect(normalizeOrderNumber(' qtn-20260701-00001 ')).toBe('QTN-20260701-00001')
  })
})
