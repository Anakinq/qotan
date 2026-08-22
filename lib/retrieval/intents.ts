export const QUERY_INTENTS = [
  'PRODUCT_AVAILABILITY',
  'PRODUCT_PRICE',
  'PRODUCT_INFORMATION',
  'PRODUCT_RECOMMENDATION',
  'PRODUCT_ALTERNATIVE',
  'BUSINESS_HOURS',
  'DELIVERY',
  'PAYMENT',
  'RETURN_POLICY',
  'FAQ',
  'GENERAL_BUSINESS_INFORMATION',
  'GREETING',
  'ORDER_STATUS',
  'ORDER_INFORMATION',
  'UNKNOWN',
] as const

export type QueryIntent = (typeof QUERY_INTENTS)[number]

export const RETRIEVAL_SOURCES = [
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
] as const

export type RetrievalSourceName = (typeof RETRIEVAL_SOURCES)[number]

export const INTENT_SOURCES: Record<QueryIntent, readonly RetrievalSourceName[]> = {
  PRODUCT_AVAILABILITY: ['products', 'inventory'],
  PRODUCT_PRICE: ['products', 'inventory'],
  PRODUCT_INFORMATION: ['products'],
  PRODUCT_RECOMMENDATION: ['products', 'inventory', 'recommendations'],
  PRODUCT_ALTERNATIVE: ['products', 'inventory', 'recommendations'],
  BUSINESS_HOURS: ['hours'],
  DELIVERY: ['delivery'],
  PAYMENT: ['payment'],
  RETURN_POLICY: ['policies'],
  FAQ: ['faqs', 'knowledge'],
  GENERAL_BUSINESS_INFORMATION: ['profile', 'knowledge'],
  GREETING: [],
  ORDER_STATUS: ['customer', 'orders'],
  ORDER_INFORMATION: ['customer', 'orders'],
  UNKNOWN: [],
}

const PRODUCT_PATTERNS: RegExp[] = [
  /\b(price|prices|cost|costs?|how much|how many|how expensive|naira|₦)\b/i,
  /\b(available|availability|in stock|out of stock|stock|have it|have this|have you got|sell(s|ing)?)\b/i,
  /\b(buy|product|products|item|items|sku|model|kind|brand|type)\b/i,
  /\b(do you carry|do you have|can you tell me about|tell me about your|describe (your|the))\b/i,
  /\b(dish|dishes|menu|meal|meals|snack|snacks|drink|drinks|dessert|desserts|option|options|variety|food|foods)\b/i,
]

const ORDER_PATTERNS: RegExp[] = [
  /\b(qtn[-\s]?\d{8}[-\s]?\d{5}|order(?:[-\s]?number| id| no\.?)?)\b/i,
  /\b(wheres?|where is|how far|status of|tracking of|track|check on|follow up on|update on)\b.*\b(order|delivery)\b/i,
  /\b(order|orders)\b.*\b(status|state|ready|progress|shipped|arrive|arrived|delivered)\b/i,
]

const HOURS_PATTERNS: RegExp[] = [
  /\b(hours|opening|closing|open\b|closed\b|time(s)?|open today|close today|working days|weekend)\b/i,
  /\b(what time|when do you open|when do you close|are you open|do you open)\b/i,
]

const DELIVERY_PATTERNS: RegExp[] = [
  /\b(deliver|delivery|shipping|ship|dispatch|arrive|arrival|pickup|home delivery)\b/i,
  /\b(delivery fee|delivery cost|how much to deliver|do you deliver|deliver to)\b/i,
]

const PAYMENT_PATTERNS: RegExp[] = [
  /\b(pay|payment|payments|paying|transfers?|bank transfer|cash|POS|card|credit|debit|installment|paystack|flutterwave)\b/i,
  /\b(how do i pay|what payment methods|how can i pay|means of payment)\b/i,
]

const RETURN_PATTERNS: RegExp[] = [
  /\b(return|returns|refund|refunds|exchange|exchanges|warranty|guarantee)\b/i,
  /\b(can i return|return policy|money back|change it)\b/i,
]

const RECOMMENDATION_PATTERNS: RegExp[] = [
  /\b(recommend|recommendation|recommendations|suggest|suggestion|suggestions|what.*good|best seller|top seller|most popular|favorite|any idea)\b/i,
  /\b(any other|what else|also buy|also bought|customers who bought|goes well with|go well with|pair with|goes with|go with)\b/i,
  /\b(what should i (get|try|buy|order|have)|what do you suggest|do you have any recommendations|give me (an )?idea)\b/i,
]

const ALTERNATIVE_PATTERNS: RegExp[] = [
  /\b(cheaper|cheapest|affordable|budget( friendly)?|less expensive|cheap(er)? option)\b/i,
  /\b(alternative|alternatives|similar|substitute|other option|another option|instead)\b/i,
  /\b(anything cheaper|any cheaper|something like|something similar|same thing.*cheaper)\b/i,
]

const FAQ_PATTERNS: RegExp[] = [
  /\b(how|what|where|when|why|which|can i|do you|is it|are you)\b/i,
  /\b(faq|question|tell me about)\b/i,
]

const GENERAL_PATTERNS: RegExp[] = [
  /\b(who are you|what are you|what is this (business|company|store|shop)|about your (business|company|store|shop))\b/i,
  /\b(business|company|store|shop|brand)\b.*\b(tell me|about|history|story|info|information)\b/i,
  /\b(where are you located|what is your address|your address|contact number|contact us|reach you|phone number|email)\b/i,
  /\b(about us|our story|our mission|our history)\b/i,
]

function matchPatterns(text: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text))
}

/**
 * Whole-message greeting detection. Anchored: the ENTIRE normalized message
 * must be a greeting, so "hi, do you have jollof?" or "this is high quality"
 * can never be swallowed. Hard-capped at 4 tokens as defense in depth.
 */
const GREETING_MESSAGE_PATTERN =
  /^(?:hi+|hello+|hey+|good\s+(?:morning|afternoon|evening)|thanks|thank\s+(?:you|u)|goodbye|bye+|okay|ok)$/

export function isGreetingMessage(rawQuery: string): boolean {
  const normalized = String(rawQuery ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!normalized) return false
  if (normalized.split(' ').length > 4) return false
  return GREETING_MESSAGE_PATTERN.test(normalized)
}

export function classifyQuery(rawQuery: string): QueryIntent {
  const query = String(rawQuery ?? '').trim()
  if (!query) return 'UNKNOWN'

  const normalized = query.toLowerCase()

  if (isGreetingMessage(normalized)) return 'GREETING'

  const hasOrderToken =
    /\b(qtn[-\s]?\d{8}[-\s]?\d{5}|order(?:[-\s]?number| id| no\.?)?)\b/.test(normalized)
  const hasStatusWord = /\b(status|state|ready|progress|shipped|arrive|arrived|delivered|where|tracking|track|when|how far|update on)\b/.test(
    normalized,
  )

  if (hasOrderToken && hasStatusWord) return 'ORDER_STATUS'
  if (hasOrderToken) return 'ORDER_INFORMATION'
  if (matchPatterns(normalized, ORDER_PATTERNS)) return 'ORDER_STATUS'

  if (matchPatterns(normalized, HOURS_PATTERNS)) return 'BUSINESS_HOURS'
  if (matchPatterns(normalized, DELIVERY_PATTERNS)) return 'DELIVERY'
  if (matchPatterns(normalized, PAYMENT_PATTERNS)) return 'PAYMENT'
  if (matchPatterns(normalized, RETURN_PATTERNS)) return 'RETURN_POLICY'
  if (matchPatterns(normalized, GENERAL_PATTERNS)) return 'GENERAL_BUSINESS_INFORMATION'

  if (matchPatterns(normalized, RECOMMENDATION_PATTERNS)) return 'PRODUCT_RECOMMENDATION'
  if (matchPatterns(normalized, ALTERNATIVE_PATTERNS)) return 'PRODUCT_ALTERNATIVE'
  if (/\bfaqs?\b/i.test(normalized)) return 'FAQ'

  if (matchPatterns(normalized, PRODUCT_PATTERNS)) {
    if (/\b(price|prices|how much|cost|costs?|naira|₦)\b/.test(normalized)) return 'PRODUCT_PRICE'
    if (/\b(available|availability|in stock|out of stock|stock|have it|have you got)\b/.test(normalized))
      return 'PRODUCT_AVAILABILITY'
    return 'PRODUCT_INFORMATION'
  }

  if (matchPatterns(normalized, FAQ_PATTERNS)) return 'FAQ'

  return 'UNKNOWN'
}
