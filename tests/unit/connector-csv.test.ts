import { describe, expect, it } from 'vitest'

import { csvConnector, parseCsv } from '@/lib/connectors/adapters/csv'
import { ConnectorInputError } from '@/lib/connectors/errors'

const PRODUCTS_CSV = [
  'entity,external_ref,name,sku,price,currency,category,description,images',
  'product,EXT-1,"Jollof, Party Size",JLR-001,3500,NGN,Food,"Spicy rice dish",https://img.test/jollof.png;https://img.test/jollof-2.png',
  'product,EXT-2,Suya,SYA-002,1500,NGN,Street,Grilled skewers,',
].join('\n')

const CUSTOMERS_CSV = ['entity,ref,name,phone,email,address', 'customer,C-1,Ada,+2348000000000,ada@test.com,10 Main St'].join('\n')

const INVENTORY_CSV = ['entity,external_ref,product_ref,quantity,low_stock_threshold', 'inventory,INV-1,EXT-1,12,5'].join('\n')

const ORDERS_CSV = [
  'entity,external_ref,customer_ref,items,discount,currency,notes',
  'order,O-1,C-1,"EXT-1:2;EXT-2:1",200,NGN,"Table 4"',
].join('\n')

describe('parseCsv', () => {
  it('parses simple rows', () => {
    expect(parseCsv('a,b\n1,2\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })

  it('handles quoted fields with commas and escaped quotes', () => {
    expect(parseCsv('name,note\n"Jollof, Party Size","said ""hi"""\n')).toEqual([
      ['name', 'note'],
      ['Jollof, Party Size', 'said "hi"'],
    ])
  })

  it('handles CRLF line endings', () => {
    expect(parseCsv('a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })

  it('handles a file without a trailing newline', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })

  it('preserves empty trailing fields', () => {
    expect(parseCsv('a,b\n1,\n')).toEqual([
      ['a', 'b'],
      ['1', ''],
    ])
  })
})

describe('csvConnector.parseAndNormalize — CSV', () => {
  it('normalizes product rows including multi-value fields', async () => {
    const records = await csvConnector.parseAndNormalize({ text: PRODUCTS_CSV, format: 'csv' })

    expect(records).toHaveLength(2)
    const [first, second] = records
    expect(first).toMatchObject({
      entityType: 'product',
      externalRef: 'EXT-1',
      name: 'Jollof, Party Size',
      sku: 'JLR-001',
      price: 3500,
      currency: 'NGN',
      category: 'Food',
      description: 'Spicy rice dish',
      images: ['https://img.test/jollof.png', 'https://img.test/jollof-2.png'],
    })
    expect(second).toMatchObject({ entityType: 'product', externalRef: 'EXT-2', sku: 'SYA-002', price: 1500 })
    expect(second).not.toHaveProperty('images')
  })

  it('accepts header aliases (ref, qty, threshold)', async () => {
    const records = await csvConnector.parseAndNormalize({
      text: 'entity,ref,product_ref,qty,threshold\ninventory,INV-9,EXT-1,4,2',
      format: 'csv',
    })

    expect(records[0]).toMatchObject({
      entityType: 'inventory',
      externalRef: 'INV-9',
      productExternalRef: 'EXT-1',
      quantity: 4,
      lowStockThreshold: 2,
    })
  })

  it('normalizes customers', async () => {
    const [record] = await csvConnector.parseAndNormalize({ text: CUSTOMERS_CSV, format: 'csv' })
    expect(record).toMatchObject({
      entityType: 'customer',
      externalRef: 'C-1',
      name: 'Ada',
      phone: '+2348000000000',
      email: 'ada@test.com',
      address: '10 Main St',
    })
  })

  it('normalizes orders with semicolon-separated items', async () => {
    const [record] = await csvConnector.parseAndNormalize({ text: ORDERS_CSV, format: 'csv' })
    expect(record).toMatchObject({
      entityType: 'order',
      externalRef: 'O-1',
      customerExternalRef: 'C-1',
      discount: 200,
      currency: 'NGN',
      notes: 'Table 4',
      items: [
        { productExternalRef: 'EXT-1', quantity: 2 },
        { productExternalRef: 'EXT-2', quantity: 1 },
      ],
    })
  })

  it('normalizes inventory rows', async () => {
    const [record] = await csvConnector.parseAndNormalize({ text: INVENTORY_CSV, format: 'csv' })
    expect(record).toMatchObject({
      entityType: 'inventory',
      externalRef: 'INV-1',
      productExternalRef: 'EXT-1',
      quantity: 12,
      lowStockThreshold: 5,
    })
  })

  it('skips blank body rows', async () => {
    const records = await csvConnector.parseAndNormalize({
      text: 'entity,external_ref,name\nproduct,A,One\n\nproduct,B,Two',
      format: 'csv',
    })
    expect(records).toHaveLength(2)
  })

  it('throws when the payload has no header row', async () => {
    await expect(csvConnector.parseAndNormalize({ text: '', format: 'csv' })).rejects.toBeInstanceOf(ConnectorInputError)
  })

  it('throws on an unsupported entity type', async () => {
    await expect(
      csvConnector.parseAndNormalize({ text: 'entity,external_ref,name\npets,A,Rex', format: 'csv' }),
    ).rejects.toBeInstanceOf(ConnectorInputError)
  })
})

describe('csvConnector.parseAndNormalize — JSON', () => {
  it('normalizes a JSON array with camelCase keys', async () => {
    const records = await csvConnector.parseAndNormalize({
      text: JSON.stringify([
        { entity: 'product', externalRef: 'J1', name: 'Rice', price: 2000 },
        { entity: 'customer', externalRef: 'C1', name: 'Bola', email: 'bola@test.com' },
      ]),
      format: 'json',
    })

    expect(records).toHaveLength(2)
    expect(records[0]).toMatchObject({ entityType: 'product', externalRef: 'J1', name: 'Rice', price: 2000 })
    expect(records[1]).toMatchObject({ entityType: 'customer', externalRef: 'C1', name: 'Bola', email: 'bola@test.com' })
  })

  it('normalizes a JSON array with snake_case keys', async () => {
    const records = await csvConnector.parseAndNormalize({
      text: JSON.stringify([{ entity: 'inventory', external_ref: 'I1', product_ref: 'J1', quantity: 9 }]),
      format: 'json',
    })
    expect(records[0]).toMatchObject({ entityType: 'inventory', externalRef: 'I1', productExternalRef: 'J1', quantity: 9 })
  })

  it('throws on malformed JSON', async () => {
    await expect(csvConnector.parseAndNormalize({ text: '{not json', format: 'json' })).rejects.toBeInstanceOf(ConnectorInputError)
  })

  it('throws when the JSON payload is not an array', async () => {
    await expect(csvConnector.parseAndNormalize({ text: '{"entity":"product"}', format: 'json' })).rejects.toBeInstanceOf(
      ConnectorInputError,
    )
  })

  it('throws when a JSON row is not an object', async () => {
    await expect(csvConnector.parseAndNormalize({ text: '[1,2]', format: 'json' })).rejects.toBeInstanceOf(ConnectorInputError)
  })
})

describe('csvConnector.parseAndNormalize — common', () => {
  it('throws when the source is missing or empty', async () => {
    await expect(csvConnector.parseAndNormalize({ text: '', format: 'csv' })).rejects.toBeInstanceOf(ConnectorInputError)
  })
})
