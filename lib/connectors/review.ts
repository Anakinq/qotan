/**
 * Record review & classification (Phase 5).
 *
 * The generic pipeline runs EVERY normalized record through this gate before
 * anything is previewed or persisted. Adapter output is treated as untrusted:
 * shapes, types, ranges and sizes are all re-validated here.
 *
 * Classification:
 *   - HARD violations (missing required fields, wrong types, unsafe ranges,
 *     malformed identifiers, payload size) -> REJECTED.
 *   - SOFT anomalies (price of 0, SKU-less product, non-http(s) image URL,
 *     order without a customer) -> REVIEW, so a manager can decide.
 *   - Everything else -> ACCEPTED.
 */

import {
  MAX_CONNECTOR_ORDER_ITEMS,
  MAX_CONNECTOR_PRODUCT_ATTRIBUTES,
  MAX_CONNECTOR_PRODUCT_IMAGES,
  MAX_CONNECTOR_PRODUCT_MEDIA,
  MAX_CONNECTOR_PRODUCT_VARIANTS,
} from './constants'
import type { NormalizedRecord, ValidationIssue } from './types'

export type Classification =
  | { status: 'accepted'; record: NormalizedRecord; validationErrors: [] }
  | { status: 'rejected'; record: NormalizedRecord; validationErrors: ValidationIssue[] }
  | { status: 'review'; record: NormalizedRecord; validationErrors: ValidationIssue[] }

const MAX_NAME_LENGTH = 300
const MAX_TEXT_LENGTH = 1000
const MAX_REF_LENGTH = 120
const MAX_IMAGE_URL_LENGTH = 2048

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function push(issues: ValidationIssue[], field: string, message: string): void {
  issues.push({ field, message })
}

// -----------------------------------------------------------------------------
// Structural guards (defense in depth against malformed adapter output).
// -----------------------------------------------------------------------------

export function isNormalizedRecord(value: unknown): value is NormalizedRecord {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  const entityType = record.entityType
  if (entityType === 'product') {
    return typeof record.externalRef === 'string' && typeof record.name === 'string'
  }
  if (entityType === 'customer') {
    return typeof record.externalRef === 'string' && typeof record.name === 'string'
  }
  if (entityType === 'inventory') {
    return (
      typeof record.externalRef === 'string' &&
      typeof record.productExternalRef === 'string' &&
      typeof record.quantity === 'number'
    )
  }
  if (entityType === 'order') {
    return (
      typeof record.externalRef === 'string' &&
      Array.isArray(record.items) &&
      (record.customerExternalRef === undefined || record.customerExternalRef === null || typeof record.customerExternalRef === 'string')
    )
  }
  return false
}

function validateExternalRef(issues: ValidationIssue[], ref: unknown, field = 'externalRef'): void {
  if (!isNonEmptyString(ref)) {
    push(issues, field, `${field} is required.`)
  } else if (ref.length > MAX_REF_LENGTH) {
    push(issues, field, `${field} must be at most ${MAX_REF_LENGTH} characters.`)
  }
}

// -----------------------------------------------------------------------------
// Per-entity validators.
// -----------------------------------------------------------------------------

function validateProduct(record: NormalizedRecord): { issues: ValidationIssue[]; softIssues: ValidationIssue[] } {
  const issues: ValidationIssue[] = []
  const softIssues: ValidationIssue[] = []
  const p = record as Extract<NormalizedRecord, { entityType: 'product' }>

  validateExternalRef(issues, p.externalRef)

  if (!isNonEmptyString(p.name)) {
    push(issues, 'name', 'name is required.')
  } else if (p.name.length > MAX_NAME_LENGTH) {
    push(issues, 'name', `name must be at most ${MAX_NAME_LENGTH} characters.`)
  }

  if (p.sku !== undefined && p.sku !== null) {
    if (!isNonEmptyString(p.sku)) {
      push(issues, 'sku', 'sku must be a non-empty string when provided.')
    } else if (p.sku.length > MAX_REF_LENGTH) {
      push(issues, 'sku', `sku must be at most ${MAX_REF_LENGTH} characters.`)
    }
  } else {
    // SKU-less products cannot be matched canonically on SKU — flag for review.
    push(softIssues, 'sku', 'Product has no SKU; it will be matched by external reference only.')
  }

  if (!isFiniteNumber(p.price)) {
    push(issues, 'price', 'price must be a number.')
  } else if (p.price < 0) {
    push(issues, 'price', 'price cannot be negative.')
  } else if (p.price === 0) {
    push(softIssues, 'price', 'Product price is 0 — confirm this is intended.')
  }

  if (p.description !== undefined && p.description !== null) {
    if (typeof p.description !== 'string') {
      push(issues, 'description', 'description must be a string.')
    } else if (p.description.length > MAX_TEXT_LENGTH) {
      push(issues, 'description', `description must be at most ${MAX_TEXT_LENGTH} characters.`)
    }
  }

  if (p.category !== undefined && p.category !== null) {
    if (!isNonEmptyString(p.category)) {
      push(issues, 'category', 'category must be a non-empty string when provided.')
    } else if (p.category.length > MAX_REF_LENGTH) {
      push(issues, 'category', `category must be at most ${MAX_REF_LENGTH} characters.`)
    }
  }

  if (p.images !== undefined && p.images !== null) {
    if (!Array.isArray(p.images)) {
      push(issues, 'images', 'images must be an array.')
    } else if (p.images.length > MAX_CONNECTOR_PRODUCT_IMAGES) {
      push(issues, 'images', `images cannot contain more than ${MAX_CONNECTOR_PRODUCT_IMAGES} entries.`)
    } else {
      for (const image of p.images) {
        if (typeof image !== 'string' || image.length === 0 || image.length > MAX_IMAGE_URL_LENGTH) {
          push(issues, 'images', 'Each image must be a string URL.')
        } else if (!isHttpUrl(image)) {
          push(softIssues, 'images', 'Image URL is not a valid http(s) address.')
        }
      }
    }
  }

  if (p.cost !== undefined && p.cost !== null) {
    if (!isFiniteNumber(p.cost)) {
      push(issues, 'cost', 'cost must be a number when provided.')
    } else if (p.cost < 0) {
      push(issues, 'cost', 'cost cannot be negative.')
    } else if (p.cost === 0) {
      // A zero cost is suspicious but not impossible — confirm on review.
      push(softIssues, 'cost', 'Product cost is 0 — confirm this is intended.')
    }
  }

  if (p.attributes !== undefined && p.attributes !== null) {
    if (typeof p.attributes !== 'object' || Array.isArray(p.attributes)) {
      push(issues, 'attributes', 'attributes must be a key/value object.')
    } else {
      const entries = Object.entries(p.attributes as Record<string, unknown>)
      if (entries.length > MAX_CONNECTOR_PRODUCT_ATTRIBUTES) {
        push(issues, 'attributes', `attributes cannot contain more than ${MAX_CONNECTOR_PRODUCT_ATTRIBUTES} entries.`)
      } else {
        for (const [key, value] of entries) {
          if (key.length === 0 || key.length > MAX_REF_LENGTH) {
            push(issues, 'attributes', `attribute name "${key}" must be 1-${MAX_REF_LENGTH} characters.`)
          }
          if (typeof value !== 'string' || value.length === 0) {
            push(issues, 'attributes', `attribute "${key}" must have a non-empty string value.`)
          } else if (value.length > MAX_TEXT_LENGTH) {
            push(issues, 'attributes', `attribute "${key}" value is too long.`)
          }
        }
      }
    }
  }

  if (p.variants !== undefined && p.variants !== null) {
    if (!Array.isArray(p.variants)) {
      push(issues, 'variants', 'variants must be an array.')
    } else if (p.variants.length > MAX_CONNECTOR_PRODUCT_VARIANTS) {
      push(issues, 'variants', `variants cannot contain more than ${MAX_CONNECTOR_PRODUCT_VARIANTS} entries.`)
    } else {
      p.variants.forEach((variant, index) => {
        const prefix = `variants[${index}]`
        if (typeof variant !== 'object' || variant === null) {
          push(issues, prefix, `${prefix} must be an object.`)
          return
        }
        const v = variant as {
          sku?: unknown
          name?: unknown
          price?: unknown
          cost?: unknown
          options?: unknown
        }
        if (v.sku !== undefined && v.sku !== null && (!isNonEmptyString(v.sku) || v.sku.length > MAX_REF_LENGTH)) {
          push(issues, `${prefix}.sku`, `${prefix} sku must be a non-empty string of at most ${MAX_REF_LENGTH} characters.`)
        }
        if (v.name !== undefined && v.name !== null && (!isNonEmptyString(v.name) || v.name.length > MAX_NAME_LENGTH)) {
          push(issues, `${prefix}.name`, `${prefix} name is invalid.`)
        }
        if (v.price !== undefined && v.price !== null) {
          if (!isFiniteNumber(v.price)) {
            push(issues, `${prefix}.price`, `${prefix} price must be a number.`)
          } else if (v.price < 0) {
            push(issues, `${prefix}.price`, `${prefix} price cannot be negative.`)
          }
        }
        if (v.cost !== undefined && v.cost !== null) {
          if (!isFiniteNumber(v.cost)) {
            push(issues, `${prefix}.cost`, `${prefix} cost must be a number.`)
          } else if (v.cost < 0) {
            push(issues, `${prefix}.cost`, `${prefix} cost cannot be negative.`)
          }
        }
        if (v.options !== undefined && v.options !== null) {
          if (typeof v.options !== 'object' || Array.isArray(v.options)) {
            push(issues, `${prefix}.options`, `${prefix} options must be a key/value object.`)
          }
        }
        if (v.sku === undefined || v.sku === null) {
          push(softIssues, `${prefix}.sku`, `Variant at index ${index} has no SKU; it will be matched on product + options only.`)
        }
      })
    }
  }

  if (p.media !== undefined && p.media !== null) {
    if (!Array.isArray(p.media)) {
      push(issues, 'media', 'media must be an array.')
    } else if (p.media.length > MAX_CONNECTOR_PRODUCT_MEDIA) {
      push(issues, 'media', `media cannot contain more than ${MAX_CONNECTOR_PRODUCT_MEDIA} entries.`)
    } else {
      p.media.forEach((media, index) => {
        const prefix = `media[${index}]`
        if (typeof media !== 'object' || media === null || typeof (media as { url?: unknown }).url !== 'string') {
          push(issues, `${prefix}.url`, `${prefix} url must be a string.`)
          return
        }
        const url = (media as { url: string }).url
        if (url.length === 0 || url.length > MAX_IMAGE_URL_LENGTH) {
          push(issues, `${prefix}.url`, `${prefix} url is invalid.`)
        } else if (!isHttpUrl(url)) {
          push(softIssues, `${prefix}.url`, 'Media URL is not a valid http(s) address.')
        }
      })
    }
  }

  return { issues, softIssues }
}

function validateCustomer(record: NormalizedRecord): { issues: ValidationIssue[]; softIssues: ValidationIssue[] } {
  const issues: ValidationIssue[] = []
  const softIssues: ValidationIssue[] = []
  const c = record as Extract<NormalizedRecord, { entityType: 'customer' }>

  validateExternalRef(issues, c.externalRef)

  if (!isNonEmptyString(c.name)) {
    push(issues, 'name', 'name is required.')
  } else if (c.name.length > MAX_NAME_LENGTH) {
    push(issues, 'name', `name must be at most ${MAX_NAME_LENGTH} characters.`)
  }

  if (c.email !== undefined && c.email !== null) {
    if (!isNonEmptyString(c.email)) {
      push(issues, 'email', 'email must be a non-empty string when provided.')
    } else if (c.email.length > 254) {
      push(issues, 'email', 'email is too long.')
    } else if (!EMAIL_RE.test(c.email)) {
      push(issues, 'email', 'email address is malformed.')
    }
  }

  if (c.phone !== undefined && c.phone !== null) {
    if (typeof c.phone !== 'string' || c.phone.length === 0) {
      push(issues, 'phone', 'phone must be a non-empty string when provided.')
    } else if (c.phone.length > 50) {
      push(issues, 'phone', 'phone is too long.')
    }
  }

  // At least one contact channel is required for a canonical customer import.
  if ((c.email === undefined || c.email === null || c.email.length === 0) && (c.phone === undefined || c.phone === null || c.phone.length === 0)) {
    push(issues, 'identity', 'customer must provide at least one of email or phone.')
  }

  for (const field of ['address', 'notes'] as const) {
    const value = c[field]
    if (value !== undefined && value !== null) {
      if (typeof value !== 'string') {
        push(issues, field, `${field} must be a string.`)
      } else if (value.length > MAX_TEXT_LENGTH) {
        push(issues, field, `${field} must be at most ${MAX_TEXT_LENGTH} characters.`)
      }
    }
  }

  return { issues, softIssues }
}

function validateInventory(record: NormalizedRecord): { issues: ValidationIssue[]; softIssues: ValidationIssue[] } {
  const issues: ValidationIssue[] = []
  const softIssues: ValidationIssue[] = []
  const i = record as Extract<NormalizedRecord, { entityType: 'inventory' }>

  validateExternalRef(issues, i.externalRef)
  validateExternalRef(issues, i.productExternalRef, 'productExternalRef')

  if (!isFiniteNumber(i.quantity)) {
    push(issues, 'quantity', 'quantity must be a number.')
  } else if (!Number.isInteger(i.quantity)) {
    push(issues, 'quantity', 'quantity must be a whole number.')
  } else if (i.quantity < 0) {
    push(issues, 'quantity', 'quantity cannot be negative.')
  }

  if (i.lowStockThreshold !== undefined && i.lowStockThreshold !== null) {
    if (!isFiniteNumber(i.lowStockThreshold)) {
      push(issues, 'lowStockThreshold', 'lowStockThreshold must be a number.')
    } else if (!Number.isInteger(i.lowStockThreshold)) {
      push(issues, 'lowStockThreshold', 'lowStockThreshold must be a whole number.')
    } else if (i.lowStockThreshold < 0) {
      push(issues, 'lowStockThreshold', 'lowStockThreshold cannot be negative.')
    }
  }

  return { issues, softIssues }
}

function validateOrder(record: NormalizedRecord): { issues: ValidationIssue[]; softIssues: ValidationIssue[] } {
  const issues: ValidationIssue[] = []
  const softIssues: ValidationIssue[] = []
  const o = record as Extract<NormalizedRecord, { entityType: 'order' }>

  validateExternalRef(issues, o.externalRef)

  if (!Array.isArray(o.items)) {
    push(issues, 'items', 'items must be an array.')
  } else if (o.items.length === 0) {
    push(issues, 'items', 'order must contain at least one item.')
  } else if (o.items.length > MAX_CONNECTOR_ORDER_ITEMS) {
    push(issues, 'items', `order cannot contain more than ${MAX_CONNECTOR_ORDER_ITEMS} items.`)
  } else {
    o.items.forEach((item, index) => {
      const prefix = `items[${index}]`
      if (typeof item !== 'object' || item === null) {
        push(issues, prefix, `${prefix} must be an object.`)
        return
      }
      const productRef = (item as { productExternalRef?: unknown }).productExternalRef
      if (!isNonEmptyString(productRef)) {
        push(issues, `${prefix}.productExternalRef`, `${prefix} is missing its product external reference.`)
      } else if (productRef.length > MAX_REF_LENGTH) {
        push(issues, `${prefix}.productExternalRef`, `${prefix} reference is too long.`)
      }
      const quantity = (item as { quantity?: unknown }).quantity
      if (!isFiniteNumber(quantity)) {
        push(issues, `${prefix}.quantity`, `${prefix} quantity must be a number.`)
      } else if (!Number.isInteger(quantity) || quantity < 1) {
        push(issues, `${prefix}.quantity`, `${prefix} quantity must be a positive whole number.`)
      }
    })
  }

  if (o.customerExternalRef !== undefined && o.customerExternalRef !== null) {
    if (!isNonEmptyString(o.customerExternalRef)) {
      push(issues, 'customerExternalRef', 'customerExternalRef must be a non-empty string when provided.')
    } else if (o.customerExternalRef.length > MAX_REF_LENGTH) {
      push(issues, 'customerExternalRef', 'customerExternalRef is too long.')
    }
  } else {
    push(softIssues, 'customerExternalRef', 'Order has no customer reference; it will be imported as a walk-in order.')
  }

  if (o.discount !== undefined && o.discount !== null) {
    if (!isFiniteNumber(o.discount)) {
      push(issues, 'discount', 'discount must be a number.')
    } else if (o.discount < 0) {
      push(issues, 'discount', 'discount cannot be negative.')
    }
  }

  if (o.notes !== undefined && o.notes !== null) {
    if (typeof o.notes !== 'string') {
      push(issues, 'notes', 'notes must be a string.')
    } else if (o.notes.length > MAX_TEXT_LENGTH) {
      push(issues, 'notes', `notes must be at most ${MAX_TEXT_LENGTH} characters.`)
    }
  }

  return { issues, softIssues }
}

/**
 * Classify a single normalized record. Hard issues reject; soft issues flag
 * for review; otherwise the record is accepted.
 */
export function classifyRecord(record: NormalizedRecord): Classification {
  let issues: ValidationIssue[] = []
  let softIssues: ValidationIssue[] = []

  switch (record.entityType) {
    case 'product':
      ;({ issues, softIssues } = validateProduct(record))
      break
    case 'customer':
      ;({ issues, softIssues } = validateCustomer(record))
      break
    case 'inventory':
      ;({ issues, softIssues } = validateInventory(record))
      break
    case 'order':
      ;({ issues, softIssues } = validateOrder(record))
      break
    default:
      return {
        status: 'rejected',
        record,
        validationErrors: [{ field: 'entityType', message: 'Unsupported entity type.' }],
      }
  }

  if (issues.length > 0) {
    return { status: 'rejected', record, validationErrors: issues }
  }
  if (softIssues.length > 0) {
    return { status: 'review', record, validationErrors: softIssues }
  }
  return { status: 'accepted', record, validationErrors: [] }
}
