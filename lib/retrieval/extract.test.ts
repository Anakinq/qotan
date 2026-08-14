import { describe, expect, it } from 'vitest'

import { extractOrderNumbers, extractSkus, isValidOrderNumber, normalizeOrderNumber } from './extract'

describe('extractOrderNumbers', () => {
  it('extracts a well-formed order number', () => {
    expect(extractOrderNumbers('What is the status of QTN-20240715-00123?')).toEqual(['QTN-20240715-00123'])
  })

  it('extracts order numbers with whitespace separators', () => {
    expect(extractOrderNumbers('check QTN 20240715 00123 please')).toEqual(['QTN-20240715-00123'])
  })

  it('extracts multiple unique order numbers', () => {
    expect(extractOrderNumbers('QTN-20240715-00123 and QTN-20240715-00124')).toEqual([
      'QTN-20240715-00123',
      'QTN-20240715-00124',
    ])
  })

  it('deduplicates repeated order numbers', () => {
    expect(extractOrderNumbers('QTN-20240715-00123 QTN-20240715-00123')).toEqual(['QTN-20240715-00123'])
  })

  it('returns an empty array when no order number is present', () => {
    expect(extractOrderNumbers('do you deliver?')).toEqual([])
    expect(extractOrderNumbers('')).toEqual([])
  })

  it('caps extracted order numbers at five', () => {
    const many = Array.from({ length: 8 }, (_, i) => `QTN-20240715-00${String(i).padStart(2, '0')}23`).join(' ')
    expect(extractOrderNumbers(many)).toHaveLength(5)
  })

  it('handles non-string input defensively', () => {
    expect(extractOrderNumbers(undefined as unknown as string)).toEqual([])
    expect(extractOrderNumbers(null as unknown as string)).toEqual([])
  })
})

describe('extractSkus', () => {
  it('extracts hyphenated SKUs from the query', () => {
    expect(extractSkus('Do you have CHK-BOX-12 in stock?')).toEqual(['CHK-BOX-12'])
  })

  it('extracts multiple SKUs', () => {
    expect(extractSkus('price for CHK-WING-6 and RIC-JOLLOF-1')).toEqual(['CHK-WING-6', 'RIC-JOLLOF-1'])
  })

  it('normalizes case and spacing', () => {
    expect(extractSkus('is chk-wing-6 available')).toEqual(['CHK-WING-6'])
  })

  it('returns an empty array when no SKU is present', () => {
    expect(extractSkus('do you deliver?')).toEqual([])
  })
})

describe('normalizeOrderNumber', () => {
  it('normalizes a bare reference to a full order number', () => {
    expect(normalizeOrderNumber('20240715-00123')).toBe('QTN-20240715-00123')
  })

  it('normalizes lowercase and spaced variants', () => {
    expect(normalizeOrderNumber('qtn 20240715 00123')).toBe('QTN-20240715-00123')
  })

  it('leaves an already-normalized value unchanged', () => {
    expect(normalizeOrderNumber('QTN-20240715-00123')).toBe('QTN-20240715-00123')
  })
})

describe('isValidOrderNumber', () => {
  it('accepts only the canonical format', () => {
    expect(isValidOrderNumber('QTN-20240715-00123')).toBe(true)
    expect(isValidOrderNumber('QTN-20240715-123')).toBe(false)
    expect(isValidOrderNumber('qtn-20240715-00123')).toBe(false)
    expect(isValidOrderNumber('ORDER-20240715-00123')).toBe(false)
  })
})
