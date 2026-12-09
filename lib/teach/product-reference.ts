import type { TeachingConversationTurn } from './types'

export interface ProductReferenceCandidate {
  id: string
  name: string
}

export type ProductReferenceResult =
  | { kind: 'resolved'; product: ProductReferenceCandidate }
  | { kind: 'ambiguous'; products: ProductReferenceCandidate[] }
  | { kind: 'unresolved' }

const REFERENCE_PATTERN =
  /\b(?:this|it|its|that price|that product|that item|that one|the previous product|the previous item|the first one'?s?|the second one'?s?|the third one'?s?|the first product|the second product|the third product|the cake)\b/i

export function isProductClarification(message: string): boolean {
  return /^(?:(?:i mean|i meant|the|that is|it's|it is|no,?\s+i mean)\b|the\s+(?:first|second|third)\s+(?:one|product|item)\b)/i.test(message.trim())
}

export function resolveProductReference(
  message: string,
  history: TeachingConversationTurn[],
  products: ProductReferenceCandidate[],
): ProductReferenceResult {
  const text = message.toLowerCase()
  const explicit = products.filter((product) => text.includes(product.name.toLowerCase()))
  if (explicit.length === 1) return { kind: 'resolved', product: explicit[0] }
  if (explicit.length > 1) return { kind: 'ambiguous', products: explicit }

  const productMentions = (content: string) => products
    .map((product) => ({ product, index: content.toLowerCase().indexOf(product.name.toLowerCase()) }))
    .filter((match) => match.index >= 0)
    .sort((a, b) => a.index - b.index)
    .map((match) => match.product)

  const latestAssistantProducts = [...history]
    .reverse()
    .filter((turn) => turn.role === 'assistant')
    .map((turn) => productMentions(turn.content))
    .find((matches) => matches.length > 0) ?? []

  const ordinal = text.match(/\b(first|1st|second|2nd|third|3rd)\b/)
  if (ordinal) {
    const index = /^(?:first|1st)$/.test(ordinal[1]) ? 0 : /^(?:second|2nd)$/.test(ordinal[1]) ? 1 : 2
    const selected = latestAssistantProducts[index]
    return selected ? { kind: 'resolved', product: selected } : { kind: 'unresolved' }
  }

  if (!REFERENCE_PATTERN.test(text)) return { kind: 'unresolved' }

  const namedCake = products.filter((product) => /\bcake\b/i.test(product.name))
  if (/\bthe cake\b/i.test(text)) {
    if (namedCake.length === 1) return { kind: 'resolved', product: namedCake[0] }
    if (namedCake.length > 1) return { kind: 'ambiguous', products: namedCake }
  }

  const latestUserAndAssistantProducts = [...history]
    .reverse()
    .flatMap((turn) => productMentions(turn.content))
  const unique = Array.from(new Map(latestUserAndAssistantProducts.map((product) => [product.id, product])).values())
  if (unique.length === 1) return { kind: 'resolved', product: unique[0] }

  if (latestAssistantProducts.length === 1) return { kind: 'resolved', product: latestAssistantProducts[0] }
  if (latestAssistantProducts.length > 1) return { kind: 'ambiguous', products: latestAssistantProducts }
  if (unique.length > 1) return { kind: 'ambiguous', products: unique }
  return { kind: 'unresolved' }
}

export function rewriteProductReference(message: string, productName: string): string {
  const rewritten = message.replace(
    /\b(?:this|its|it|that price|that product|that item|that one|the previous product|the previous item|the first one(?:['’]s)?|the second one(?:['’]s)?|the third one(?:['’]s)?|the first product|the second product|the third product)\b/i,
    productName,
  )
  return rewritten.replace(/\bchange\s+(.+?)\s+to\s+(?=(?:₦|naira|NGN)?\s*[\d,.])/i, (_match, rawTarget: string) => {
    const target = rawTarget.replace(/\s+price$/i, '').trim()
    return `change price of ${target} to `
  })
}
