import { describe, expect, it } from 'vitest'

import {
  classifyProductImportRows,
  MAX_PRODUCT_CSV_ROWS,
  parseProductCsv,
  ProductCsvImportError,
  type ExistingProductRecord,
} from './csv-import'

describe('parseProductCsv', () => {
  it('parses quoted fields and normalizes product values', () => {
    const rows = parseProductCsv(
      'name,price,sku,description,currency\r\n"Tea, Earl Grey",12.5,TEA-1,"Loose leaf, 100g",usd\r\n',
    )

    expect(rows).toEqual([
      {
        rowNumber: 2,
        product: {
          name: 'Tea, Earl Grey',
          price: 12.5,
          sku: 'TEA-1',
          description: 'Loose leaf, 100g',
          currency: 'USD',
        },
        errors: [],
      },
    ])
  })

  it('returns row-level validation errors without dropping valid rows', () => {
    const rows = parseProductCsv('name,price\nValid product,25\n,not-a-price\nPrecise,1.234')

    expect(rows[0].product?.name).toBe('Valid product')
    expect(rows[1].product).toBeNull()
    expect(rows[1].errors.length).toBeGreaterThan(0)
    expect(rows[2].errors).toContain('Price must have no more than 2 decimal places.')
  })

  it('rejects malformed quoting, unsupported columns, and over-limit row counts', () => {
    expect(() => parseProductCsv('name,price\n"Open,3')).toThrow(ProductCsvImportError)
    expect(() => parseProductCsv('name,price,inventory\nItem,3,4')).toThrow(/headers/)
    expect(() => parseProductCsv('x'.repeat(1_048_577))).toThrow(/KB or smaller/)

    const csv = `name,price\n${Array.from({ length: MAX_PRODUCT_CSV_ROWS + 1 }, () => 'Item,1').join('\n')}`
    expect(() => parseProductCsv(csv)).toThrow(/more than/)
  })
})

describe('classifyProductImportRows', () => {
  it('skips exact existing products and does not overwrite same-SKU differences', () => {
    const parsedRows = parseProductCsv('name,price,sku\nExisting,10,EX-1\nChanged,12,EX-1\nNew,5,NEW-1')
    const existing: ExistingProductRecord[] = [
      { name: 'Existing', description: null, sku: 'EX-1', price: '10.00', currency: 'NGN' },
    ]

    const result = classifyProductImportRows(parsedRows, existing)

    expect(result.map((row) => row.status)).toEqual(['duplicate', 'invalid', 'ready'])
    expect(result[0].reason).toMatch(/exact product already exists/)
    expect(result[1].reason).toMatch(/will not be overwritten/)
  })

  it('skips exact duplicates repeated within the CSV and rejects conflicting repeated SKUs', () => {
    const parsedRows = parseProductCsv('name,price,sku\nSame,10,S-1\nSame,10,S-1\nOther,11,S-1')

    const result = classifyProductImportRows(parsedRows, [])

    expect(result.map((row) => row.status)).toEqual(['ready', 'duplicate', 'invalid'])
    expect(result[1].reason).toContain('CSV row 2')
    expect(result[2].reason).toContain('conflicts')
  })
})
