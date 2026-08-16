/**
 * CSV / JSON reference connector (Phase 5).
 *
 * REFERENCE CONNECTOR — not for production use. It reads an in-band CSV or
 * JSON payload only: no external network access, no credentials, no provider.
 * It exists to prove the full Phase 5 lifecycle end-to-end
 * (input -> parse -> normalize -> validate -> classify -> preview -> persist
 * -> record outcomes -> finalize job -> audit) and to give other adapters a
 * concrete shape to copy. The generic pipeline never knows it exists; it is
 * reached through the connector registry like any future provider adapter.
 *
 * CSV format (header row required; fields are case-insensitive):
 *   products:   entity, external_ref, name, sku, price, currency, category, description, images,
 *               cost (Phase 6), attributes (Phase 6), variants (Phase 6), media (Phase 6)
 *   customers:  entity, external_ref, name, phone, email, address, notes
 *   inventory:  entity, external_ref, product_ref, quantity, low_stock_threshold
 *   orders:     entity, external_ref, customer_ref, items, discount, currency, notes
 *
 * Multi-value fields (images, order items) are ';'-separated.
 * Order items use "productRef:quantity;productRef:quantity".
 * Phase 6 fields: `attributes` accepts JSON or "key=value;key=value"; `variants`
 * and `media` accept JSON arrays (e.g. [{"sku":"XL","name":"Large","price":2000}]).
 *
 * JSON format: an array of objects with the same field names (camelCase or
 * snake_case accepted).
 */

import { ConnectorInputError } from '../errors'
import type {
  ConnectorAdapter,
  ConnectorSourceInput,
  NormalizedProductMediaRecord,
  NormalizedProductVariantRecord,
  NormalizedRecord,
} from '../types'

const HEADER_ALIASES: Record<string, string[]> = {
  entity: ['entity', 'entity_type', 'type'],
  externalRef: ['external_ref', 'externalref', 'externalRef', 'ref', 'id'],
  name: ['name'],
  sku: ['sku'],
  price: ['price'],
  currency: ['currency'],
  category: ['category'],
  description: ['description'],
  images: ['images', 'image_urls'],
  cost: ['cost', 'cost_price', 'costprice'],
  attributes: ['attributes', 'attrs', 'metadata'],
  variants: ['variants'],
  media: ['media'],
  phone: ['phone', 'phone_number'],
  email: ['email'],
  address: ['address'],
  notes: ['notes'],
  productRef: ['product_ref', 'productRef', 'productExternalRef', 'productexternalref', 'productref'],
  quantity: ['quantity', 'qty'],
  lowStockThreshold: ['low_stock_threshold', 'threshold', 'lowStockThreshold'],
  customerRef: ['customer_ref', 'customerRef', 'customerExternalRef', 'customerexternalref', 'customerref'],
  items: ['items'],
  discount: ['discount'],
}

const ENTITY_TYPES = new Set(['product', 'customer', 'inventory', 'order'])

// -----------------------------------------------------------------------------
// RFC-4180-ish CSV parser (quoted fields, escaped quotes, CRLF tolerance).
// -----------------------------------------------------------------------------

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]

    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        field += char
      }
      continue
    }

    if (char === '"') {
      inQuotes = true
      continue
    }
    if (char === ',') {
      row.push(field)
      field = ''
      continue
    }
    if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      continue
    }
    if (char === '\r') {
      continue
    }
    field += char
  }

  // Trailing field/row (no trailing newline).
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  return rows
}

function pick(row: Record<string, unknown>, key: string): unknown {
  for (const alias of HEADER_ALIASES[key] ?? [key]) {
    if (row[alias] !== undefined && row[alias] !== null && String(row[alias]).trim() !== '') {
      return row[alias]
    }
  }
  return undefined
}

function optionalString(row: Record<string, unknown>, key: string): string | null {
  const value = pick(row, key)
  if (value === undefined) return null
  return String(value).trim()
}

function optionalNumber(row: Record<string, unknown>, key: string): number | undefined {
  const value = pick(row, key)
  if (value === undefined) return undefined
  const parsed = Number(String(value))
  return Number.isFinite(parsed) ? parsed : NaN
}

function splitList(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined
  const raw = String(value)
  if (raw.trim() === '') return undefined
  return raw
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
}

function normalizeProduct(row: Record<string, unknown>): NormalizedRecord {
  const images = splitList(pick(row, 'images'))
  const cost = optionalNumber(row, 'cost')
  const attributes = parseAttributes(pick(row, 'attributes'))
  const variants = optionalJsonArray(pick(row, 'variants'))
  const media = optionalJsonArray(pick(row, 'media'))
  return {
    entityType: 'product',
    externalRef: String(pick(row, 'externalRef') ?? ''),
    name: String(pick(row, 'name') ?? ''),
    ...(optionalString(row, 'description') !== null ? { description: optionalString(row, 'description') as string } : {}),
    ...(optionalString(row, 'sku') !== null ? { sku: optionalString(row, 'sku') as string } : {}),
    price: optionalNumber(row, 'price') ?? NaN,
    ...(optionalString(row, 'currency') !== null ? { currency: optionalString(row, 'currency') as string } : {}),
    ...(optionalString(row, 'category') !== null ? { category: optionalString(row, 'category') as string } : {}),
    ...(images ? { images } : {}),
    ...(cost !== undefined && !Number.isNaN(cost) ? { cost } : {}),
    ...(attributes !== undefined ? { attributes } : {}),
    ...(variants !== undefined ? { variants: variants as NormalizedProductVariantRecord[] } : {}),
    ...(media !== undefined ? { media: media as NormalizedProductMediaRecord[] } : {}),
  }
}

/** Parse Phase 6 attributes: JSON object or "key=value;key=value" pairs. */
function parseAttributes(value: unknown): Record<string, string> | undefined {
  if (value === undefined || value === null) return undefined
  const raw = String(value)
  if (raw.trim() === '') return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, string>
    }
  } catch {
    // fall through to ';'-separated key=value pairs below
  }
  const result: Record<string, string> = {}
  for (const part of raw.split(';')) {
    const trimmed = part.trim()
    if (trimmed.length === 0) continue
    const eq = trimmed.indexOf('=')
    if (eq > 0) {
      result[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim()
    }
  }
  return Object.keys(result).length > 0 ? result : undefined
}

/**
 * Parse a Phase 6 JSON-array field (variants/media). On success returns the
 * array; otherwise returns the raw string so the review gate rejects it with
 * a precise message rather than silently dropping data.
 */
function optionalJsonArray(value: unknown): unknown {
  if (value === undefined || value === null) return undefined
  const raw = String(value)
  if (raw.trim() === '') return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : raw
  } catch {
    return raw
  }
}

function normalizeCustomer(row: Record<string, unknown>): NormalizedRecord {
  return {
    entityType: 'customer',
    externalRef: String(pick(row, 'externalRef') ?? ''),
    name: String(pick(row, 'name') ?? ''),
    ...(optionalString(row, 'phone') !== null ? { phone: optionalString(row, 'phone') as string } : {}),
    ...(optionalString(row, 'email') !== null ? { email: optionalString(row, 'email') as string } : {}),
    ...(optionalString(row, 'address') !== null ? { address: optionalString(row, 'address') as string } : {}),
    ...(optionalString(row, 'notes') !== null ? { notes: optionalString(row, 'notes') as string } : {}),
  }
}

function normalizeInventory(row: Record<string, unknown>): NormalizedRecord {
  return {
    entityType: 'inventory',
    externalRef: String(pick(row, 'externalRef') ?? ''),
    productExternalRef: String(pick(row, 'productRef') ?? ''),
    quantity: optionalNumber(row, 'quantity') ?? NaN,
    ...(optionalNumber(row, 'lowStockThreshold') !== undefined
      ? { lowStockThreshold: optionalNumber(row, 'lowStockThreshold') }
      : {}),
  }
}

function parseOrderItems(value: unknown): { productExternalRef: string; quantity: number }[] {
  const parts = splitList(value)
  if (!parts) return []
  return parts.map((part) => {
    const [productRef, quantityRaw] = part.split(':')
    const quantity = Number(quantityRaw)
    return { productExternalRef: productRef.trim(), quantity: Number.isFinite(quantity) ? quantity : NaN }
  })
}

function normalizeOrder(row: Record<string, unknown>): NormalizedRecord {
  const customerRef = optionalString(row, 'customerRef')
  const discount = optionalNumber(row, 'discount')
  return {
    entityType: 'order',
    externalRef: String(pick(row, 'externalRef') ?? ''),
    ...(customerRef !== null ? { customerExternalRef: customerRef } : {}),
    items: parseOrderItems(pick(row, 'items')),
    ...(discount !== undefined ? { discount } : {}),
    ...(optionalString(row, 'currency') !== null ? { currency: optionalString(row, 'currency') as string } : {}),
    ...(optionalString(row, 'notes') !== null ? { notes: optionalString(row, 'notes') as string } : {}),
  }
}

function normalizeRow(value: unknown): NormalizedRecord {
  if (typeof value !== 'object' || value === null) {
    throw new ConnectorInputError('Connector payload contains a non-object row.')
  }

  const row = value as Record<string, unknown>
  const entityRaw = String(pick(row, 'entity') ?? '').toLowerCase()
  if (!ENTITY_TYPES.has(entityRaw)) {
    throw new ConnectorInputError(`Connector payload contains an unsupported entity "${entityRaw}".`)
  }

  switch (entityRaw) {
    case 'product':
      return normalizeProduct(row)
    case 'customer':
      return normalizeCustomer(row)
    case 'inventory':
      return normalizeInventory(row)
    case 'order':
      return normalizeOrder(row)
    default:
      throw new ConnectorInputError(`Unsupported entity "${entityRaw}".`)
  }
}

function normalizeJsonRows(value: unknown): NormalizedRecord[] {
  if (!Array.isArray(value)) {
    throw new ConnectorInputError('JSON connector payload must be an array of records.')
  }
  return value.map((record) => normalizeRow(record))
}

function normalizeCsvRows(rows: string[][]): NormalizedRecord[] {
  if (rows.length === 0) {
    throw new ConnectorInputError('CSV connector payload has no header row.')
  }

  const headers = rows[0].map((header) => header.trim().toLowerCase())
  const body = rows.slice(1).filter((row) => row.some((cell) => cell.trim() !== ''))

  return body.map((cells) => {
    const record: Record<string, unknown> = {}
    headers.forEach((header, index) => {
      if (header.length === 0) return
      record[header] = cells[index] ?? ''
    })
    return normalizeRow(record)
  })
}

export const csvConnector: ConnectorAdapter = {
  connectorType: 'csv',
  authKind: 'none',
  async parseAndNormalize(source: ConnectorSourceInput): Promise<NormalizedRecord[]> {
    if (!source || typeof source.text !== 'string' || source.text.length === 0) {
      throw new ConnectorInputError('CSV connector payload is required.')
    }

    if (source.format === 'json') {
      let parsed: unknown
      try {
        parsed = JSON.parse(source.text)
      } catch {
        throw new ConnectorInputError('JSON connector payload is malformed.')
      }
      return normalizeJsonRows(parsed)
    }

    let rows: string[][]
    try {
      rows = parseCsv(source.text)
    } catch {
      throw new ConnectorInputError('CSV connector payload is malformed.')
    }
    return normalizeCsvRows(rows)
  },
}
