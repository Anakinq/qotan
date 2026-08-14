const ORDER_NUMBER_PATTERN = /qtn[-\s]?\d{8}[-\s]?\d{5}/gi

const ORDER_NUMBER_LIKE = /^QTN-\d{8}-\d{5}$/

const SKU_PATTERN = /(?:^|\s)([A-Z0-9]{2,}(?:-[A-Z0-9]{1,})+)(?=$|\s)/g

export const ORDER_NUMBER_FORMAT = 'QTN-YYYYMMDD-XXXXX'

export function extractOrderNumbers(rawQuery: string): string[] {
  const query = String(rawQuery ?? '')
  const matches = query.match(ORDER_NUMBER_PATTERN) ?? []
  const normalized = matches.map((match) => match.replace(/[\s-]/g, '-').toUpperCase().replace(/^QTN-?/, 'QTN-'))
  return Array.from(new Set(normalized)).slice(0, 5)
}

export function extractSkus(rawQuery: string): string[] {
  const query = String(rawQuery ?? '').toUpperCase()
  const matches = query.match(SKU_PATTERN) ?? []
  const normalized = matches
    .map((match) => match.trim().replace(/\s+/g, '-'))
    .filter((token) => !ORDER_NUMBER_LIKE.test(token))
  return Array.from(new Set(normalized)).slice(0, 10)
}

export function normalizeOrderNumber(input: string): string {
  const raw = String(input ?? '')
  const match = raw.toUpperCase().match(/(?:QTN[-\s]?)?(\d{8})[-\s]?(\d{5})/)
  if (!match) return raw.toUpperCase()
  return `QTN-${match[1]}-${match[2]}`
}

export function isValidOrderNumber(input: string): boolean {
  return /^QTN-\d{8}-\d{5}$/.test(String(input ?? ''))
}
