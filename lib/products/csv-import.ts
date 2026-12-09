import { productCreateSchema } from '@/lib/validation/schemas'

export const MAX_PRODUCT_CSV_BYTES = 1_048_576
export const MAX_PRODUCT_CSV_ROWS = 500

export interface ProductImportRecord {
  name: string
  description?: string
  sku?: string
  price: number
  currency: string
}

export interface ParsedProductCsvRow {
  rowNumber: number
  product: ProductImportRecord | null
  errors: string[]
}

export interface ExistingProductRecord {
  name: string
  description: string | null
  sku: string | null
  price: number | string
  currency: string
}

export interface ProductImportPreviewRow extends ParsedProductCsvRow {
  status: 'ready' | 'duplicate' | 'invalid'
  reason?: string
}

export class ProductCsvImportError extends Error {}

const HEADER_ALIASES: Record<string, keyof ProductImportRecord> = {
  name: 'name',
  product_name: 'name',
  description: 'description',
  details: 'description',
  sku: 'sku',
  stock_keeping_unit: 'sku',
  price: 'price',
  unit_price: 'price',
  currency: 'currency',
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let afterQuote = false
  let justEndedRow = false

  const finishField = () => {
    row.push(field)
    field = ''
    afterQuote = false
  }
  const finishRow = () => {
    finishField()
    rows.push(row)
    row = []
    justEndedRow = true
    if (rows.length > MAX_PRODUCT_CSV_ROWS + 1) {
      throw new ProductCsvImportError(`CSV cannot contain more than ${MAX_PRODUCT_CSV_ROWS} product rows.`)
    }
  }

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]

    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          quoted = false
          afterQuote = true
        }
      } else {
        field += character
      }
      justEndedRow = false
      continue
    }

    if (afterQuote && character !== ',' && character !== '\r' && character !== '\n') {
      throw new ProductCsvImportError('CSV contains unexpected characters after a quoted field.')
    }
    if (character === '"') {
      if (field.length !== 0 || afterQuote) {
        throw new ProductCsvImportError('CSV contains a quote inside an unquoted field.')
      }
      quoted = true
      justEndedRow = false
      continue
    }
    if (character === ',') {
      finishField()
      justEndedRow = false
      continue
    }
    if (character === '\r' || character === '\n') {
      finishRow()
      if (character === '\r' && text[index + 1] === '\n') index += 1
      continue
    }

    field += character
    justEndedRow = false
  }

  if (quoted) throw new ProductCsvImportError('CSV contains an unterminated quoted field.')
  if (!justEndedRow && (field.length > 0 || row.length > 0 || afterQuote)) {
    finishField()
    rows.push(row)
  }
  return rows
}

function normalizeHeader(header: string): string {
  return header.trim().replace(/^\uFEFF/, '').toLowerCase().replace(/[\s-]+/g, '_')
}

function normalizeProduct(value: Record<string, string>, rowNumber: number): ParsedProductCsvRow {
  const price = value.price?.trim() === '' ? Number.NaN : Number(value.price)
  if (Number.isFinite(price) && !Number.isInteger(price * 100)) {
    return { rowNumber, product: null, errors: ['Price must have no more than 2 decimal places.'] }
  }
  const candidate = {
    name: value.name?.trim() ?? '',
    price,
    currency: value.currency?.trim() ? value.currency.trim().toUpperCase() : 'NGN',
    ...(value.description?.trim() ? { description: value.description.trim() } : {}),
    ...(value.sku?.trim() ? { sku: value.sku.trim() } : {}),
  }
  const parsed = productCreateSchema.safeParse(candidate)
  if (!parsed.success) {
    const errors = [...new Set(parsed.error.issues.map((issue) => issue.message))]
    return { rowNumber, product: null, errors }
  }

  return {
    rowNumber,
    product: {
      name: parsed.data.name,
      price: parsed.data.price,
      currency: parsed.data.currency,
      ...(parsed.data.description ? { description: parsed.data.description } : {}),
      ...(parsed.data.sku ? { sku: parsed.data.sku } : {}),
    },
    errors: [],
  }
}

export function parseProductCsv(csv: string): ParsedProductCsvRow[] {
  if (new TextEncoder().encode(csv).byteLength > MAX_PRODUCT_CSV_BYTES) {
    throw new ProductCsvImportError(`CSV file must be ${MAX_PRODUCT_CSV_BYTES / 1024} KB or smaller.`)
  }

  const rows = parseCsvRows(csv)
  if (rows.length === 0) throw new ProductCsvImportError('CSV must include a header row.')

  const originalHeaders = rows[0].map(normalizeHeader)
  const headers = originalHeaders.map((header) => HEADER_ALIASES[header])
  if (headers.some((header) => header === undefined)) {
    throw new ProductCsvImportError('CSV headers may only include name, description, sku, price, and currency.')
  }
  if (new Set(headers).size !== headers.length) {
    throw new ProductCsvImportError('CSV contains duplicate product columns.')
  }
  if (!headers.includes('name') || !headers.includes('price')) {
    throw new ProductCsvImportError('CSV must include name and price columns.')
  }

  const contentRows = rows.slice(1).filter((cells) => cells.some((cell) => cell.trim() !== ''))
  if (contentRows.length === 0) throw new ProductCsvImportError('CSV contains no product rows.')
  if (contentRows.length > MAX_PRODUCT_CSV_ROWS) {
    throw new ProductCsvImportError(`CSV cannot contain more than ${MAX_PRODUCT_CSV_ROWS} product rows.`)
  }

  return contentRows.map((cells, index) => {
    const values: Record<string, string> = {}
    headers.forEach((header, columnIndex) => {
      if (header) values[header] = cells[columnIndex] ?? ''
    })
    if (cells.length > headers.length) {
      return { rowNumber: index + 2, product: null, errors: ['This row has more cells than the header.'] }
    }
    return normalizeProduct(values, index + 2)
  })
}

function canonicalProduct(product: ProductImportRecord | ExistingProductRecord): string {
  return JSON.stringify([
    product.name.trim(),
    product.sku?.trim() || null,
    product.description?.trim() || null,
    Number(product.price),
    product.currency.trim().toUpperCase(),
  ])
}

export function classifyProductImportRows(
  parsedRows: ParsedProductCsvRow[],
  existingProducts: ExistingProductRecord[],
): ProductImportPreviewRow[] {
  const bySku = new Map<string, ExistingProductRecord[]>()
  const byName = new Map<string, ExistingProductRecord[]>()
  for (const product of existingProducts) {
    if (product.sku) bySku.set(product.sku, [...(bySku.get(product.sku) ?? []), product])
    byName.set(product.name, [...(byName.get(product.name) ?? []), product])
  }

  const seenProducts = new Map<string, number>()
  const seenSkus = new Map<string, { canonical: string; rowNumber: number }>()

  return parsedRows.map((row): ProductImportPreviewRow => {
    if (!row.product) {
      return { ...row, status: 'invalid', reason: row.errors.join(' ') }
    }

    const productKey = canonicalProduct(row.product)
    const existingMatches = row.product.sku
      ? bySku.get(row.product.sku) ?? []
      : byName.get(row.product.name) ?? []
    if (existingMatches.some((existing) => canonicalProduct(existing) === productKey)) {
      seenProducts.set(productKey, row.rowNumber)
      return { ...row, status: 'duplicate', reason: 'An exact product already exists; it will be left unchanged.' }
    }
    if (row.product.sku && existingMatches.length > 0) {
      return { ...row, status: 'invalid', reason: 'This SKU already belongs to a different product; it will not be overwritten.' }
    }

    const earlierExact = seenProducts.get(productKey)
    if (earlierExact !== undefined) {
      return { ...row, status: 'duplicate', reason: `Exact duplicate of CSV row ${earlierExact}.` }
    }

    if (row.product.sku) {
      const earlierSku = seenSkus.get(row.product.sku)
      if (earlierSku) {
        return {
          ...row,
          status: 'invalid',
          reason: earlierSku.canonical === productKey
            ? `Exact duplicate of CSV row ${earlierSku.rowNumber}.`
            : `SKU conflicts with different product data in CSV row ${earlierSku.rowNumber}.`,
        }
      }
      seenSkus.set(row.product.sku, { canonical: productKey, rowNumber: row.rowNumber })
    }

    seenProducts.set(productKey, row.rowNumber)
    return { ...row, status: 'ready' }
  })
}
